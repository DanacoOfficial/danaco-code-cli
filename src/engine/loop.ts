// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł pętli rozmowy. Odpowiada za przepływ pionowy jednej wiadomości operatora: żądanie do
// modelu, strumień tekstu, wykonanie wywołanych narzędzi, odesłanie wyników i kolejne tury aż do
// odpowiedzi końcowej albo limitu tur, z automatyczną kompaktacją historii po przekroczeniu progu.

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

// --- Zależności pętli ---
/** Wynik wykonania jednego narzędzia w postaci odsyłanej modelowi. */
interface ToolOutcome {
  content: string;
  isError: boolean;
}

/** Wywołanie narzędzia zażądane przez model. */
interface ToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

/**
 * Zdarzenia pętli dla warstwy prezentacji: przyrost tekstu, początek i koniec narzędzia,
 * zakończona odpowiedź modelu z identyfikatorem żądania oraz każde surowe zdarzenie strumienia
 * (tryb usługi przekazuje je klientowi jako wiersze `stream_event`).
 */
interface LoopEvents {
  text?(delta: string): void;
  toolStart?(call: ToolCall): void;
  toolEnd?(call: ToolCall, outcome: ToolOutcome): void;
  message?(message: Message, requestId: string): void;
  compacted?(beforeTokens: number): void;
  stopped?(reason: string): void;
  streamEvent?(event: StreamEvent): void;
}

/**
 * Ustawienia kompaktacji: próg zajętości kontekstu w tokenach, limit długości streszczenia i
 * polecenie streszczenia wysyłane do modelu.
 */
interface CompactionOptions {
  thresholdTokens: number;
  maxTokens: number;
  prompt: string;
}

/**
 * Ustawienia jednego przebiegu pętli. `send` wysyła żądanie strumieniowe, `prepare` może zmienić
 * treść żądania tuż przed wysłaniem (plan cache), `execute` wykonuje narzędzie.
 */
interface LoopOptions {
  model: string;
  maxTokens: number;
  maxTurns: number;
  system: string;
  tools: ToolDefinition[];
  history: MessageParam[];
  send(params: MessageCreateParams, signal: AbortSignal): MessageStreamResult;
  execute(call: ToolCall, signal: AbortSignal): Promise<ToolOutcome>;
  prepare?(params: MessageCreateParams): MessageCreateParams;
  compaction?: CompactionOptions;
  classifier?(): OutputCheck;
  events?: LoopEvents;
  signal: AbortSignal;
}

/**
 * Ocena wyjścia modelu w trakcie odbioru. Klasyfikator wad kodowania zwraca powód, gdy treść
 * wywołania narzędzia jest wadliwa; pętla przerywa wtedy strumień i odsyła powód modelowi.
 */
interface OutputCheck {
  observe(event: StreamEvent): { reason: string } | undefined;
}

/** Powód zakończenia przebiegu: odpowiedź końcowa, limit tur albo przerwanie przez operatora. */
type LoopEnd = "completed" | "max_turns" | "aborted";

/** Wynik przebiegu: powód zakończenia, liczba tur i ostatnia odpowiedź modelu. */
interface LoopResult {
  end: LoopEnd;
  turns: number;
  last: Message | undefined;
}

// --- Przekształcenia treści ---
/** Zamienia blok odpowiedzi modelu na blok wiadomości odsyłanej w historii. */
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

/** Wybiera z odpowiedzi wywołania narzędzi w kolejności, w jakiej podał je model. */
function toolCalls(message: Message): ToolCall[] {
  const calls: ToolCall[] = [];
  for (const block of message.content)
    if (block.type === "tool_use") calls.push({ id: block.id, name: block.name, input: block.input });
  return calls;
}

/** Buduje blok wyniku narzędzia dla modelu. */
function toolResult(call: ToolCall, outcome: ToolOutcome): ToolResultBlockParam {
  const block: ToolResultBlockParam = { type: "tool_result", tool_use_id: call.id, content: outcome.content };
  if (outcome.isError) block.is_error = true;
  return block;
}

// --- Kompaktacja ---
/** Zajętość kontekstu po odpowiedzi: wszystkie tokeny wejścia razem z cache oraz tokeny wyjścia. */
function contextTokens(message: Message): number {
  const usage = message.usage;
  return (
    usage.input_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + usage.output_tokens
  );
}

/** Zbiera tekst odpowiedzi modelu z bloków tekstowych. */
function replyText(message: Message): string {
  return message.content
    .filter((block) => block.type === "text")
    .map((block) => (block.type === "text" ? block.text : ""))
    .join("\n")
    .trim();
}

/**
 * Zastępuje historię streszczeniem przygotowanym przez model. Nowa historia to jedna wiadomość
 * operatora ze streszczeniem i poleceniem kontynuacji, więc nie zostają w niej wyniki narzędzi
 * bez odpowiadających im wywołań.
 */
async function compactHistory(options: LoopOptions, compaction: CompactionOptions): Promise<void> {
  const request: MessageCreateParams = {
    model: options.model,
    max_tokens: compaction.maxTokens,
    system: options.system,
    messages: [...options.history, { role: "user", content: compaction.prompt }],
  };
  const stream = options.send(options.prepare ? options.prepare(request) : request, options.signal);
  for await (const _event of stream) void _event;
  const summary = replyText(await stream.finalMessage());
  options.history.splice(0, options.history.length, {
    role: "user",
    content: `Summary of the earlier conversation:\n\n${summary}\n\nContinue the work from where it stopped.`,
  });
}

// --- Pojedyncza tura ---
/** Wysyła jedno żądanie, przekazuje przyrosty tekstu i zwraca kompletną odpowiedź. */
async function requestTurn(
  options: LoopOptions,
): Promise<{ message: Message; requestId: string } | { stopped: string; text: string }> {
  const base: MessageCreateParams = {
    model: options.model,
    max_tokens: options.maxTokens,
    system: options.system,
    messages: options.history,
  };
  if (options.tools.length > 0) base.tools = options.tools;
  const params = options.prepare ? options.prepare(base) : base;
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
        return { stopped: rejection.reason, text };
      }
    }
    return { message: await stream.finalMessage(), requestId: stream.requestId };
  } finally {
    options.signal.removeEventListener("abort", relay);
  }
}

/** Wykonuje kolejno wywołania narzędzi z odpowiedzi i zwraca bloki wyników. */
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

/** Uruchamia kompaktację, gdy zajętość kontekstu po odpowiedzi osiągnęła próg z ustawień. */
async function compactIfNeeded(options: LoopOptions, message: Message): Promise<void> {
  const compaction = options.compaction;
  if (!compaction || compaction.thresholdTokens <= 0 || options.signal.aborted) return;
  const used = contextTokens(message);
  if (used < compaction.thresholdTokens) return;
  await compactHistory(options, compaction);
  options.events?.compacted?.(used);
}

// --- Przebieg pętli ---
/**
 * Prowadzi rozmowę od ostatniej wiadomości w historii do odpowiedzi końcowej. Historia jest
 * uzupełniana w miejscu o odpowiedzi modelu i wyniki narzędzi, żeby kolejna wiadomość operatora
 * kontynuowała tę samą rozmowę.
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
export type { CompactionOptions, LoopEnd, LoopEvents, LoopOptions, LoopResult, OutputCheck, ToolCall, ToolOutcome };
