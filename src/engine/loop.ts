// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Pętla rozmowy dla jednej wiadomości operatora: żądanie do modelu, wykonanie wywołanych narzędzi
// i kolejne tury aż do odpowiedzi końcowej lub limitu tur. Po przekroczeniu progu historia jest
// kompaktowana automatycznie.

import type { MessageStreamResult } from "../sdk/messages.ts";
import type { StreamEvent } from "../sdk/stream-events.ts";
import type {
  ContentBlock,
  ContentBlockParam,
  Message,
  MessageCreateParams,
  MessageParam,
  TextBlockParam,
  ToolDefinition,
  ToolResultBlockParam,
} from "../sdk/types.ts";
import type { DegradationAction, PlannedRequest } from "../cache/index.ts";
import type { PlacementFacts } from "./pipeline-ports.ts";

interface ToolOutcome {
  content: string;
  isError: boolean;
}

interface ToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

/** Surowe zdarzenia strumienia tryb usługi przekazuje klientowi jako wiersze `stream_event`. */
interface LoopEvents {
  text?(delta: string): void;
  toolStart?(call: ToolCall): void;
  toolEnd?(call: ToolCall, outcome: ToolOutcome): void;
  message?(message: Message, requestId: string): void;
  compacted?(beforeTokens: number): void;
  stopped?(reason: string): void;
  streamEvent?(event: StreamEvent): void;
}

interface CompactionOptions {
  thresholdTokens: number;
  maxTokens: number;
  prompt: string;
}

/**
 * Port cache pętli: nakłada plan znaczników (z realnym kontekstem), odczytuje fakty rozmieszczenia
 * i prowadzi maszynę degradacji błędów 400/413 (jedno ponowienie końca promptu, zdjęcie znacznika
 * z ogona `api_system`).
 */
interface LoopCachePort {
  prepare(params: MessageCreateParams): { params: MessageCreateParams; plan: PlannedRequest };
  placementFactsOf(plan: PlannedRequest): PlacementFacts;
  onWireError(status: number, message: string, facts: PlacementFacts): DegradationAction;
  onRetrySucceeded(): void;
}

/**
 * `cache` (gdy podany) buduje żądanie z planem cache i obsługuje ponowienie po błędzie znaczników;
 * w jego braku treść żądania może zmienić `prepare`. `shouldCompact` zastępuje stały próg kompaktacji.
 */
interface LoopOptions {
  model: string;
  maxTokens: number;
  maxTurns: number;
  system: string | TextBlockParam[];
  tools: ToolDefinition[];
  history: MessageParam[];
  send(params: MessageCreateParams, signal: AbortSignal): MessageStreamResult;
  execute(call: ToolCall, signal: AbortSignal): Promise<ToolOutcome>;
  prepare?(params: MessageCreateParams): MessageCreateParams;
  cache?: LoopCachePort;
  compaction?: CompactionOptions;
  shouldCompact?(usedTokens: number): boolean;
  classifier?(): OutputCheck;
  events?: LoopEvents;
  signal: AbortSignal;
}

/**
 * Gdy treść wywołania narzędzia jest wadliwa, pętla przerywa strumień i odsyła modelowi powód.
 */
interface OutputCheck {
  observe(event: StreamEvent): { reason: string } | undefined;
}

type LoopEnd = "completed" | "max_turns" | "aborted";

interface LoopResult {
  end: LoopEnd;
  turns: number;
  last: Message | undefined;
}

function toParam(block: ContentBlock): ContentBlockParam {
  switch (block.type) {
    case "text":
      return { type: "text", text: block.text };
    case "tool_use":
      return { type: "tool_use", id: block.id, name: block.name, input: block.input };
    case "thinking":
      return { type: "thinking", thinking: block.thinking, signature: block.signature };
    case "redacted_thinking":
      return { type: "redacted_thinking", data: block.data };
  }
}

function toolCalls(message: Message): ToolCall[] {
  const calls: ToolCall[] = [];
  for (const block of message.content)
    if (block.type === "tool_use") calls.push({ id: block.id, name: block.name, input: block.input });
  return calls;
}

function toolResult(call: ToolCall, outcome: ToolOutcome): ToolResultBlockParam {
  const block: ToolResultBlockParam = { type: "tool_result", tool_use_id: call.id, content: outcome.content };
  if (outcome.isError) block.is_error = true;
  return block;
}

/** Zajętość kontekstu to tokeny wejścia (także z cache) i tokeny wyjścia. */
function contextTokens(message: Message): number {
  const usage = message.usage;
  return (
    usage.input_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + usage.output_tokens
  );
}

function replyText(message: Message): string {
  return message.content
    .filter((block) => block.type === "text")
    .map((block) => (block.type === "text" ? block.text : ""))
    .join("\n")
    .trim();
}

type TurnOutcome = { message: Message; requestId: string } | { stopped: string; text: string };

/** Przygotowanie żądania: port cache (z planem), zaczep `prepare` albo treść bez zmian. */
function prepareRequest(options: LoopOptions, base: MessageCreateParams): { params: MessageCreateParams; plan: PlannedRequest | undefined } {
  if (options.cache) return options.cache.prepare(base);
  if (options.prepare) return { params: options.prepare(base), plan: undefined };
  return { params: base, plan: undefined };
}

/** Status i treść błędu API ze strumienia; inne błędy nie podlegają degradacji znaczników. */
function wireErrorOf(error: unknown): { status: number; message: string } | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const status = (error as { status?: unknown }).status;
  if (typeof status !== "number") return undefined;
  const message = (error as { message?: unknown }).message;
  return { status, message: typeof message === "string" ? message : "" };
}

/**
 * Żądanie kompaktujące niesie ten sam system i tools co tura (prompt jako ostatnia wiadomość user),
 * aby prefiks cache był wspólny. Nowa historia to jedna wiadomość ze streszczeniem.
 */
async function compactHistory(options: LoopOptions, compaction: CompactionOptions): Promise<void> {
  const base: MessageCreateParams = {
    model: options.model,
    max_tokens: compaction.maxTokens,
    system: options.system,
    messages: [...options.history, { role: "user", content: compaction.prompt }],
  };
  if (options.tools.length > 0) base.tools = options.tools;
  const prepared = prepareRequest(options, base);
  const stream = options.send(prepared.params, options.signal);
  for await (const _event of stream) void _event;
  const summary = replyText(await stream.finalMessage());
  options.history.splice(0, options.history.length, {
    role: "user",
    content: `Summary of the earlier conversation:\n\n${summary}\n\nContinue the work from where it stopped.`,
  });
}

/** Jedna próba strumienia: akumuluje tekst, sprawdza klasyfikator i zwraca wiadomość albo przerwanie. */
async function consumeStream(options: LoopOptions, params: MessageCreateParams, controller: AbortController): Promise<TurnOutcome> {
  const check = options.classifier?.();
  const stream = options.send(params, controller.signal);
  let text = "";
  for await (const envelope of stream) {
    const event = envelope.event;
    options.events?.streamEvent?.(event);
    if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
      text += event.delta.text;
      options.events?.text?.(event.delta.text);
    }
    const rejection = check?.observe(event);
    if (rejection !== undefined) {
      controller.abort();
      return { stopped: rejection.reason, text };
    }
  }
  return { message: await stream.finalMessage(), requestId: stream.requestId };
}

async function requestTurn(options: LoopOptions): Promise<TurnOutcome> {
  const base: MessageCreateParams = {
    model: options.model,
    max_tokens: options.maxTokens,
    system: options.system,
    messages: options.history,
  };
  if (options.tools.length > 0) base.tools = options.tools;
  const controller = new AbortController();
  const relay = (): void => controller.abort();
  options.signal.addEventListener("abort", relay, { once: true });
  try {
    let prepared = prepareRequest(options, base);
    for (let attempt = 0; ; attempt++) {
      try {
        const outcome = await consumeStream(options, prepared.params, controller);
        if (attempt > 0 && "message" in outcome) options.cache?.onRetrySucceeded();
        return outcome;
      } catch (error) {
        const wire = attempt === 0 ? wireErrorOf(error) : undefined;
        const action =
          wire !== undefined && options.cache !== undefined && prepared.plan !== undefined
            ? options.cache.onWireError(wire.status, wire.message, options.cache.placementFactsOf(prepared.plan))
            : undefined;
        if (action === undefined) throw error;
        // Degradacja zmieniła stan znaczników; ponowne przygotowanie daje żądanie bez odrzuconego znacznika.
        prepared = prepareRequest(options, base);
      }
    }
  } finally {
    options.signal.removeEventListener("abort", relay);
  }
}

async function runTools(calls: ToolCall[], options: LoopOptions): Promise<ToolResultBlockParam[]> {
  const results: ToolResultBlockParam[] = [];
  for (const call of calls) {
    options.events?.toolStart?.(call);
    const outcome = options.signal.aborted
      ? { content: "The operator interrupted the turn before this tool ran.", isError: true }
      : await options.execute(call, options.signal);
    options.events?.toolEnd?.(call, outcome);
    results.push(toolResult(call, outcome));
  }
  return results;
}

async function compactIfNeeded(options: LoopOptions, message: Message): Promise<void> {
  const compaction = options.compaction;
  if (!compaction || options.signal.aborted) return;
  const used = contextTokens(message);
  // Próg z okna modelu (`shouldCompact`) ma pierwszeństwo nad stałym progiem w tokenach.
  const should = options.shouldCompact ? options.shouldCompact(used) : compaction.thresholdTokens > 0 && used >= compaction.thresholdTokens;
  if (!should) return;
  await compactHistory(options, compaction);
  options.events?.compacted?.(used);
}

/**
 * Historia jest uzupełniana w miejscu, aby kolejna wiadomość operatora kontynuowała tę samą rozmowę.
 */
async function runLoop(options: LoopOptions): Promise<LoopResult> {
  let last: Message | undefined;
  for (let turn = 1; turn <= options.maxTurns; turn++) {
    if (options.signal.aborted) return { end: "aborted", turns: turn - 1, last };
    const turnResult = await requestTurn(options);
    if ("stopped" in turnResult) {
      const partial = turnResult.text.trim() === "" ? "" : turnResult.text + "\n\n";
      options.history.push({ role: "assistant", content: partial + "[Output stopped by the coding-defect classifier.]" });
      options.history.push({ role: "user", content: turnResult.stopped });
      options.events?.stopped?.(turnResult.stopped);
      continue;
    }
    const { message, requestId } = turnResult;
    last = message;
    options.events?.message?.(message, requestId);
    options.history.push({ role: "assistant", content: message.content.map(toParam) });
    const calls = toolCalls(message);
    // Pauza tury po stronie serwera: wiadomość asystenta zostaje w historii, a kolejne żądanie ją kontynuuje.
    if (message.stop_reason === "pause_turn" && calls.length === 0) continue;
    if (message.stop_reason !== "tool_use" || calls.length === 0) {
      await compactIfNeeded(options, message);
      return { end: "completed", turns: turn, last };
    }
    options.history.push({ role: "user", content: await runTools(calls, options) });
    await compactIfNeeded(options, message);
  }
  return { end: "max_turns", turns: options.maxTurns, last };
}

export { compactHistory, contextTokens, runLoop, toParam, toolCalls, toolResult };
export type { CompactionOptions, LoopCachePort, LoopEnd, LoopEvents, LoopOptions, LoopResult, OutputCheck, ToolCall, ToolOutcome };
