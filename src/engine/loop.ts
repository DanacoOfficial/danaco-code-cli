// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Pętla rozmowy dla jednej wiadomości operatora: żądanie do modelu, wykonanie wywołanych narzędzi
// i kolejne tury aż do odpowiedzi końcowej lub limitu tur. Po przekroczeniu progu historia jest
// kompaktowana automatycznie żądaniem ze wspólnym prefiksem cache; odmowa 400 dotycząca znacznika
// cache daje jedno ponowienie.

import type { MessageStreamResult } from "../sdk/messages.ts";
import type { StreamEvent } from "../sdk/stream-events.ts";
import type {
  ContentBlock,
  ContentBlockParam,
  Message,
  MessageCreateParams,
  MessageParam,
  ToolDefinition,
  ToolResultBlockParam,
} from "../sdk/types.ts";
import { normalizeUsage } from "../cache/usage.ts";

interface ToolOutcome {
  content: string;
  isError: boolean;
}

interface ToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

/** Źródło zapytania żądań kompaktacji; tura wątku głównego nie ustawia źródła. */
const COMPACT_SOURCE = "compact";

/** Wskazówki planu cache dla jednego żądania; `skipCacheWrite` cofa znacznik końca o jedną wiadomość. */
interface PrepareRequest {
  querySource?: string;
  skipCacheWrite?: boolean;
  canMarkApiSystem?: boolean;
  scopeRefused?: boolean;
}

interface SentRequest {
  params: MessageCreateParams;
  message: Message;
  requestId: string;
  request: PrepareRequest;
}

/** Kompakcja ze wspólnym prefiksem tury albo, po błędzie lub odpowiedzi bez tekstu, żądaniem samodzielnym. */
interface CompactionOutcome {
  mode: "shared" | "fallback";
  reason?: "no_text_response" | "error";
}

/** Degradacja znaczników cache po odmowie 400: najwyżej jedno ponowienie, stan zapamiętany w sesji. */
interface RequestRecovery {
  canMarkApiSystem(): boolean;
  scopeRefused(): boolean;
  adjust(params: MessageCreateParams): MessageCreateParams;
  recover(error: unknown, params: MessageCreateParams, reprepare: () => MessageCreateParams): MessageCreateParams | undefined;
  retried(requestId: string): void;
}

/** Surowe zdarzenia strumienia tryb usługi przekazuje klientowi jako wiersze `stream_event`. */
interface LoopEvents {
  text?(delta: string): void;
  toolStart?(call: ToolCall): void;
  toolEnd?(call: ToolCall, outcome: ToolOutcome): void;
  message?(message: Message, requestId: string): void;
  /** Każda odpowiedź modelu, także na żądanie kompaktacji, z treścią wysłaną na drut. */
  request?(sent: SentRequest): void;
  compacted?(beforeTokens: number): void;
  compaction?(outcome: CompactionOutcome): void;
  stopped?(reason: string): void;
  streamEvent?(event: StreamEvent): void;
}

interface CompactionOptions {
  thresholdTokens: number;
  maxTokens: number;
  prompt: string;
}

/** Funkcja `prepare` może zmienić treść żądania tuż przed wysłaniem (plan cache). */
interface LoopOptions {
  model: string;
  maxTokens: number;
  maxTurns: number;
  system: string;
  tools: ToolDefinition[];
  history: MessageParam[];
  send(params: MessageCreateParams, signal: AbortSignal): MessageStreamResult;
  execute(call: ToolCall, signal: AbortSignal): Promise<ToolOutcome>;
  prepare?(params: MessageCreateParams, request: PrepareRequest): MessageCreateParams;
  recovery?: RequestRecovery;
  compaction?: CompactionOptions;
  classifier?(): OutputCheck;
  events?: LoopEvents;
  /** Treści zdarzeń doręczenia narzędzi w tle oczekujące na wejście do rozmowy; odbiór opróżnia kolejkę. */
  deliveries?(): string[];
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

/** Zajętość kontekstu to tokeny wejścia (także z cache) i tokeny wyjścia z usage po normalizacji. */
function contextTokens(message: Message): number {
  const usage = normalizeUsage(message.usage);
  return usage.inputTokens + usage.cacheReadTokens + usage.cacheCreationTokens + usage.outputTokens;
}

function replyText(message: Message): string {
  return message.content
    .filter((block) => block.type === "text")
    .map((block) => (block.type === "text" ? block.text : ""))
    .join("\n")
    .trim();
}

type TurnReply = { message: Message; requestId: string } | { stopped: string; text: string; requestId: string };

type SharedSummary = { summary: string } | { reason: "no_text_response" | "error" };

/** Plan cache, a po nim zdjęcie znaczników wyłączonych przez degradację w sesji. */
function prepared(options: LoopOptions, base: MessageCreateParams, request: PrepareRequest): MessageCreateParams {
  const recovery = options.recovery;
  const hints = recovery === undefined ? request : { ...request, canMarkApiSystem: recovery.canMarkApiSystem(), scopeRefused: recovery.scopeRefused() };
  const params = options.prepare ? options.prepare(base, hints) : base;
  return recovery === undefined ? params : recovery.adjust(params);
}

/**
 * Odmowa dotycząca znacznika cache daje jedno ponowienie z treścią wskazaną przez degradację; błąd
 * ponowienia wraca do degradacji, aby drugi taki błąd wyczerpał ponowienia w sesji.
 */
async function withRecovery<T extends { requestId: string }>(
  options: LoopOptions,
  base: MessageCreateParams,
  request: PrepareRequest,
  attempt: (params: MessageCreateParams) => Promise<T>,
): Promise<{ result: T; params: MessageCreateParams }> {
  const replan = (): MessageCreateParams => prepared(options, base, request);
  const params = replan();
  try {
    return { result: await attempt(params), params };
  } catch (error) {
    const retry = options.signal.aborted ? undefined : options.recovery?.recover(error, params, replan);
    if (retry === undefined) throw error;
    try {
      const result = await attempt(retry);
      options.recovery?.retried(result.requestId);
      return { result, params: retry };
    } catch (failure) {
      options.recovery?.recover(failure, retry, replan);
      throw failure;
    }
  }
}

async function drain(options: LoopOptions, params: MessageCreateParams): Promise<{ message: Message; requestId: string }> {
  const stream = options.send(params, options.signal);
  for await (const _event of stream) void _event;
  return { message: await stream.finalMessage(), requestId: stream.requestId };
}

async function summarize(options: LoopOptions, base: MessageCreateParams, request: PrepareRequest): Promise<string> {
  const { result, params } = await withRecovery(options, base, request, (next) => drain(options, next));
  options.events?.request?.({ params, message: result.message, requestId: result.requestId, request });
  return replyText(result.message);
}

/**
 * Wspólny prefiks z turą (model, system, narzędzia i historia) czyta cache tury, a cofnięty znacznik
 * końca nie zapisuje ogona kompaktacji. Przerwanie kończy kompaktację, inny błąd daje powrót.
 */
async function sharedSummary(options: LoopOptions, compaction: CompactionOptions, prompt: MessageParam): Promise<SharedSummary> {
  const base: MessageCreateParams = { model: options.model, max_tokens: compaction.maxTokens, system: options.system, messages: [...options.history, prompt] };
  if (options.tools.length > 0) base.tools = options.tools;
  try {
    const summary = await summarize(options, base, { querySource: COMPACT_SOURCE, skipCacheWrite: true });
    return summary === "" ? { reason: "no_text_response" } : { summary };
  } catch (error) {
    if (options.signal.aborted) throw error;
    return { reason: "error" };
  }
}

/** Żądanie samodzielne, bez narzędzi, powstaje tylko po nieudanym żądaniu ze wspólnym prefiksem. */
function standaloneSummary(options: LoopOptions, compaction: CompactionOptions, prompt: MessageParam): Promise<string> {
  const base: MessageCreateParams = { model: options.model, max_tokens: compaction.maxTokens, system: options.system, messages: [...options.history, prompt] };
  return summarize(options, base, { querySource: COMPACT_SOURCE });
}

/**
 * Nowa historia to jedna wiadomość ze streszczeniem, więc nie zostają w niej wyniki bez wywołań.
 */
async function compactHistory(options: LoopOptions, compaction: CompactionOptions): Promise<CompactionOutcome> {
  const prompt: MessageParam = { role: "user", content: compaction.prompt };
  const shared = await sharedSummary(options, compaction, prompt);
  const outcome: CompactionOutcome = "summary" in shared ? { mode: "shared" } : { mode: "fallback", reason: shared.reason };
  const summary = "summary" in shared ? shared.summary : await standaloneSummary(options, compaction, prompt);
  options.history.splice(0, options.history.length, {
    role: "user",
    content: `Summary of the earlier conversation:\n\n${summary}\n\nContinue the work from where it stopped.`,
  });
  options.events?.compaction?.(outcome);
  return outcome;
}

async function streamTurn(options: LoopOptions, params: MessageCreateParams): Promise<TurnReply> {
  const check = options.classifier?.();
  const controller = new AbortController();
  const relay = (): void => controller.abort();
  options.signal.addEventListener("abort", relay, { once: true });
  try {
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
        return { stopped: rejection.reason, text, requestId: stream.requestId };
      }
    }
    return { message: await stream.finalMessage(), requestId: stream.requestId };
  } finally {
    options.signal.removeEventListener("abort", relay);
  }
}

async function requestTurn(options: LoopOptions): Promise<TurnReply> {
  const base: MessageCreateParams = {
    model: options.model,
    max_tokens: options.maxTokens,
    system: options.system,
    messages: options.history,
  };
  if (options.tools.length > 0) base.tools = options.tools;
  const { result, params } = await withRecovery(options, base, {}, (next) => streamTurn(options, next));
  if ("message" in result) options.events?.request?.({ params, message: result.message, requestId: result.requestId, request: {} });
  return result;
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
  if (!compaction || compaction.thresholdTokens <= 0 || options.signal.aborted) return;
  const used = contextTokens(message);
  if (used < compaction.thresholdTokens) return;
  await compactHistory(options, compaction);
  options.events?.compacted?.(used);
}

/** Zdarzenia doręczenia dołączają do ostatniej wiadomości użytkownika, aby role w historii się przeplatały. */
function injectDeliveries(options: LoopOptions): void {
  const texts = options.deliveries?.() ?? [];
  if (texts.length === 0) return;
  const blocks: ContentBlockParam[] = texts.map((text) => ({ type: "text", text }));
  const last = options.history.at(-1);
  if (last === undefined || last.role !== "user") {
    options.history.push({ role: "user", content: blocks });
    return;
  }
  const own: ContentBlockParam[] = typeof last.content === "string" ? [{ type: "text", text: last.content }] : last.content;
  last.content = [...own, ...blocks];
}

/**
 * Historia jest uzupełniana w miejscu, aby kolejna wiadomość operatora kontynuowała tę samą rozmowę.
 */
async function runLoop(options: LoopOptions): Promise<LoopResult> {
  let last: Message | undefined;
  for (let turn = 1; turn <= options.maxTurns; turn++) {
    if (options.signal.aborted) return { end: "aborted", turns: turn - 1, last };
    injectDeliveries(options);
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

export { compactHistory, contextTokens, injectDeliveries, replyText, runLoop, toParam, toolCalls, toolResult };
export type {
  CompactionOptions,
  CompactionOutcome,
  LoopEnd,
  LoopEvents,
  LoopOptions,
  LoopResult,
  OutputCheck,
  PrepareRequest,
  RequestRecovery,
  SentRequest,
  ToolCall,
  ToolOutcome,
};
