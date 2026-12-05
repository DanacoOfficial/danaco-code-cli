// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/engine/loop.ts
// Responsibility:   moduł prowadzi pętlę rozmowy dla jednej wiadomości Operatora, wysyłając żądania do modelu, wykonując wywołane narzędzia i powtarzając tury aż do odpowiedzi końcowej albo limitu tur. Przed każdym żądaniem krok kompakcji sprawdza zajętość kontekstu, a odpowiedź `prompt is too long` daje jedną kompakcję oraz ponowienie; odmowa 400 dotycząca znacznika cache daje jedno ponowienie z planem po degradacji.
// Dependencies:     moduł korzysta z warstwy cache, warstwy sdk oraz typów modułów compact-prompt i compact-run.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { isPromptTooLong } from "../cache/wire-errors.ts";
import { ApiError } from "@danaco-code-cli/sdk/errors.ts";
import type { MessageStreamResult } from "@danaco-code-cli/sdk/messages.ts";
import type { StreamEvent } from "@danaco-code-cli/sdk/stream-events.ts";
import type {
  ContentBlock,
  ContentBlockParam,
  Message,
  MessageCreateParams,
  MessageParam,
  ToolDefinition,
  ToolResultBlockParam,
} from "@danaco-code-cli/sdk/types.ts";
import { PROMPT_TOO_LONG_NOTICE } from "./compact-prompt.ts";
import type { CompactionOutcome } from "./compact-run.ts";

/** To wynik wykonania narzędzia: treść przekazywana modelowi oraz oznaczenie błędu. */
interface ToolOutcome {
  content: string;
  isError: boolean;
}

/** To wywołanie narzędzia zgłoszone przez model: identyfikator, nazwa oraz wejście. */
interface ToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

/** Wskazówki planu cache dla jednego żądania; `skipCacheWrite` cofa znacznik końca o jedną wiadomość. */
interface PrepareHint {
  querySource?: string;
  skipCacheWrite?: boolean;
  canMarkApiSystem?: boolean;
  scopeRefused?: boolean;
}

/** Odpowiedź modelu z treścią wysłaną na drut i wskazówkami planu, z którymi powstało żądanie. */
interface SentRequest {
  params: MessageCreateParams;
  message: Message;
  requestId: string;
  request: PrepareHint;
}

/** To degradacja znaczników cache po odmowie 400: najwyżej jedno ponowienie, stan zapamiętany w sesji. */
interface RequestRecovery {
  canMarkApiSystem(): boolean;
  scopeRefused(): boolean;
  recover(error: unknown, params: MessageCreateParams, reprepare: () => MessageCreateParams): MessageCreateParams | undefined;
}

/** Surowe zdarzenia strumienia tryb usługi przekazuje klientowi jako wiersze `stream_event`. */
interface LoopEvents {
  text?(delta: string): void;
  toolStart?(call: ToolCall): void;
  toolEnd?(call: ToolCall, outcome: ToolOutcome): void;
  message?(message: Message, requestId: string): void;
  compacted?(outcome: CompactionOutcome): void;
  stopped?(reason: string): void;
  streamEvent?(event: StreamEvent): void;
}

/**
 * To wspólna baza żądań tury, kompakcji i wyciągu pamięci. `prepare` nakłada plan cache tuż przed
 * wysłaniem, `recovery` daje jedno ponowienie po odmowie znacznika, a `settle` dostaje każdą
 * odpowiedź modelu. `querySource` to źródło zapytania żądań tury; wątek główny go nie ustawia.
 */
interface RequestBase {
  model: string;
  system: string;
  tools: ToolDefinition[];
  history: MessageParam[];
  send(params: MessageCreateParams, signal: AbortSignal): MessageStreamResult;
  prepare?(params: MessageCreateParams, hint?: PrepareHint): MessageCreateParams;
  recovery?: RequestRecovery;
  settle?(sent: SentRequest): void;
  querySource?: string;
  signal: AbortSignal;
}

/** To zakończenie tury przez kontrolę kontekstu wraz z treścią powiadomienia. */
interface CompactStop {
  end: "blocking_limit" | "rapid_refill_breaker";
  notice: string;
}

/** To wynik kroku przed żądaniem: kompakcja, zakończenie tury albo brak zmian. */
interface CompactStep {
  outcome?: CompactionOutcome;
  stop?: CompactStop;
}

/**
 * To kompakcja w pętli: `started` na początku pętli, `before` przed każdym żądaniem, `observed` po
 * każdej odpowiedzi, `continued` po wynikach narzędzi, `overflow` po `prompt is too long`.
 */
interface LoopCompaction {
  started(): void;
  before(base: RequestBase): Promise<CompactStep>;
  observed(message: Message, base: RequestBase): void;
  continued(): void;
  overflow(base: RequestBase): Promise<CompactionOutcome | undefined>;
}

/**
 * To opcje pętli agenta: limity tokenów i tur, wykonawca narzędzi oraz opcjonalne ustawienia
 * kompakcji.
 */
interface LoopOptions extends RequestBase {
  maxTokens: number;
  maxTurns: number;
  execute(call: ToolCall, signal: AbortSignal): Promise<ToolOutcome>;
  compaction?: LoopCompaction;
  classifier?(): OutputCheck;
  events?: LoopEvents;
  /** Treści zdarzeń doręczenia narzędzi w tle oczekujące na wejście do rozmowy; odbiór opróżnia kolejkę. */
  deliveries?(): string[];
}

/**
 * Gdy treść wywołania narzędzia jest wadliwa, pętla przerywa strumień i odsyła modelowi powód.
 */
interface OutputCheck {
  observe(event: StreamEvent): { reason: string } | undefined;
}

/** To powód zakończenia pętli rozmowy. */
type LoopEnd = "completed" | "max_turns" | "aborted" | "blocking_limit" | "rapid_refill_breaker" | "prompt_too_long";

/** `notice` opisuje zakończenie tury przez kontrolę kontekstu. */
interface LoopResult {
  end: LoopEnd;
  turns: number;
  last: Message | undefined;
  notice?: string;
}

/** Przekształca blok treści odpowiedzi modelu na blok parametru wiadomości historii. */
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

/** Wydobywa z wiadomości modelu listę wywołań narzędzi. */
function toolCalls(message: Message): ToolCall[] {
  const calls: ToolCall[] = [];
  for (const block of message.content)
    if (block.type === "tool_use") calls.push({ id: block.id, name: block.name, input: block.input });
  return calls;
}

/** Buduje blok wyniku narzędzia dla wcześniejszego wywołania. */
function toolResult(call: ToolCall, outcome: ToolOutcome): ToolResultBlockParam {
  const block: ToolResultBlockParam = { type: "tool_result", tool_use_id: call.id, content: outcome.content };
  if (outcome.isError) block.is_error = true;
  return block;
}

/** Łączy bloki tekstowe wiadomości modelu w pojedynczy przycięty napis. */
function replyText(message: Message): string {
  return message.content
    .filter((block) => block.type === "text")
    .map((block) => (block.type === "text" ? block.text : ""))
    .join("\n")
    .trim();
}

/** To odpowiedź 400 albo 413 z treścią `prompt is too long` (lub równoważną) od API. */
function isPromptTooLongError(failure: unknown): boolean {
  return failure instanceof ApiError && (failure.status === 400 || failure.status === 413) && isPromptTooLong(failure.message);
}

/** To plan cache ze stanem degradacji sesji. */
function prepared(base: RequestBase, params: MessageCreateParams, hint: PrepareHint): MessageCreateParams {
  const recovery = base.recovery;
  const hints = recovery === undefined ? hint : { ...hint, canMarkApiSystem: recovery.canMarkApiSystem(), scopeRefused: recovery.scopeRefused() };
  return base.prepare ? base.prepare(params, hints) : params;
}

/** Odmowa dotycząca znacznika cache albo bety zasięgu daje jedno ponowienie z planem po degradacji. */
async function withRecovery<T>(
  base: RequestBase,
  params: MessageCreateParams,
  hint: PrepareHint,
  attempt: (params: MessageCreateParams) => Promise<T>,
  signal: AbortSignal = base.signal,
): Promise<{ result: T; params: MessageCreateParams }> {
  const replan = (): MessageCreateParams => prepared(base, params, hint);
  const first = replan();
  try {
    return { result: await attempt(first), params: first };
  } catch (error) {
    const retry = signal.aborted ? undefined : base.recovery?.recover(error, first, replan);
    if (retry === undefined) throw error;
    return { result: await attempt(retry), params: retry };
  }
}

/** Żądanie pomocnicze (streszczenie) bez strumieniowania do Operatora; odpowiedź trafia do `settle`. */
async function drainRequest(base: RequestBase, params: MessageCreateParams, hint: PrepareHint, signal: AbortSignal = base.signal): Promise<Message> {
  const attempt = async (next: MessageCreateParams): Promise<{ message: Message; requestId: string }> => {
    const stream = base.send(next, signal);
    for await (const _event of stream) void _event;
    return { message: await stream.finalMessage(), requestId: stream.requestId };
  };
  const { result, params: sent } = await withRecovery(base, params, hint, attempt, signal);
  base.settle?.({ params: sent, message: result.message, requestId: result.requestId, request: hint });
  return result.message;
}

type TurnReply = { message: Message; requestId: string } | { stopped: string; text: string; requestId: string };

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
  const hint: PrepareHint = options.querySource === undefined ? {} : { querySource: options.querySource };
  const { result, params } = await withRecovery(options, base, hint, (next) => streamTurn(options, next));
  if ("message" in result) options.settle?.({ params, message: result.message, requestId: result.requestId, request: hint });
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

/**
 * Zdarzenie kompakcji uruchamia reakcję sesji; zdarzenia doręczone przez nią (definicje narzędzi
 * natywnych z zachowanych wiadomości) wchodzą do pierwszego żądania po kompakcji.
 */
async function compacted(options: LoopOptions, outcome: CompactionOutcome): Promise<void> {
  options.events?.compacted?.(outcome);
  await new Promise((resolve) => setImmediate(resolve));
  injectDeliveries(options);
}

/** Krok kompakcji przed żądaniem; zwraca powód zakończenia tury bez żądania. */
async function compactBefore(options: LoopOptions): Promise<CompactStop | undefined> {
  if (options.compaction === undefined || options.signal.aborted) return undefined;
  const step = await options.compaction.before(options);
  if (step.outcome !== undefined) await compacted(options, step.outcome);
  return step.stop;
}

/** Pierwsze `prompt is too long` w pętli daje kompakcję i ponowienie; kolejne kończy turę. */
async function requestWithOverflow(options: LoopOptions, overflow: { spent: boolean }): Promise<TurnReply | { end: "prompt_too_long"; notice: string }> {
  try {
    return await requestTurn(options);
  } catch (failure) {
    if (!isPromptTooLongError(failure) || options.signal.aborted) throw failure;
    const outcome = overflow.spent ? undefined : await options.compaction?.overflow(options);
    overflow.spent = true;
    if (outcome === undefined) return { end: "prompt_too_long", notice: PROMPT_TOO_LONG_NOTICE };
    await compacted(options, outcome);
    return requestWithOverflow(options, overflow);
  }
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
  const overflow = { spent: false };
  options.compaction?.started();
  for (let turn = 1; turn <= options.maxTurns; turn++) {
    if (options.signal.aborted) return { end: "aborted", turns: turn - 1, last };
    injectDeliveries(options);
    const stop = await compactBefore(options);
    if (stop !== undefined) return { end: stop.end, turns: turn - 1, last, notice: stop.notice };
    const turnResult = await requestWithOverflow(options, overflow);
    if ("end" in turnResult) return { end: turnResult.end, turns: turn - 1, last, notice: turnResult.notice };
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
    options.compaction?.observed(message, options);
    const calls = toolCalls(message);
    // Pauza tury po stronie serwera: wiadomość asystenta zostaje w historii, a kolejne żądanie ją kontynuuje.
    if (message.stop_reason === "pause_turn" && calls.length === 0) continue;
    if (message.stop_reason !== "tool_use" || calls.length === 0) return { end: "completed", turns: turn, last };
    options.history.push({ role: "user", content: await runTools(calls, options) });
    options.compaction?.continued();
  }
  return { end: "max_turns", turns: options.maxTurns, last };
}

export { drainRequest, injectDeliveries, isPromptTooLongError, replyText, runLoop, toParam, toolCalls, toolResult, withRecovery };
export type {
  CompactStep,
  CompactStop,
  LoopCompaction,
  LoopEnd,
  LoopEvents,
  LoopOptions,
  LoopResult,
  OutputCheck,
  PrepareHint,
  RequestBase,
  RequestRecovery,
  SentRequest,
  ToolCall,
  ToolOutcome,
};

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
