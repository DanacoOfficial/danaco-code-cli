// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/engine/context-management.ts
// Responsibility:   moduł czyści stare wyniki narzędzi po powrocie z bezczynności, stosując edycję serwera `clear_tool_uses_20250919` w polu `context_management` z odpowiednią betą, wyłącza tę edycję po odrzuceniu przez API i ponawia żądanie oraz wykonuje mikrokompakcję historii, gdy edycja serwera jest niedostępna. Treści wyników narzędzi natywnych pochodzące z doręczeń czyści po stronie klienta, ponieważ edycja serwera obejmuje wyłącznie bloki `tool_result`.
// Dependencies:     moduł korzysta z node:fs i node:path, warstw config, core i sdk oraz z modułu delivered-results.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { defineGroup, readGroup } from "@danaco-code-cli/config/index.ts";
import type { EnvSource } from "@danaco-code-cli/config/index.ts";
import { applyMicrocompact, planMicrocompact, resolveCoreConfig, toolUseIds } from "../core/index.ts";
import type { ContentBlock as CoreBlock, ConversationMessage } from "../core/index.ts";
import { ApiError } from "@danaco-code-cli/sdk/errors.ts";
import type { MessageStreamResult } from "@danaco-code-cli/sdk/messages.ts";
import type { ContentBlockParam, ContextEdit, MessageCreateParams, MessageParam } from "@danaco-code-cli/sdk/types.ts";
import { deliveredResults, replaceDelivered } from "./delivered-results.ts";
import type { DeliveredResult } from "./delivered-results.ts";

/** To grupa zmiennych środowiskowych sterujących czyszczeniem starych wyników narzędzi po bezczynności. */
const TOOL_CLEARING = defineGroup("CONTEXT", {
  TOOL_CLEARING: { kind: "string", fallback: "on" },
  TOOL_CLEARING_IDLE_SECONDS: { kind: "number", fallback: 3900 },
  TOOL_CLEARING_KEEP: { kind: "number", fallback: 12 },
  TOOL_CLEARING_CLEAR_AT_LEAST_TOKENS: { kind: "number", fallback: 20000 },
});

/** Identyfikator bety API wymaganej do przesłania pola `context_management`. */
const CONTEXT_MANAGEMENT_BETA = "context-management-2025-06-27";
/** Próg wyzwolenia edycji leży o 15 wywołań nad liczbą zachowanych (pierwowzór: `OCe.minTriggerToolUses`). */
const TRIGGER_MARGIN = 15;
const STRATEGY_REFUSAL = /\S{1,128} does not support the \W?clear_tool_uses_20250919\W? context management strategy/;
const FIELD_REJECTION = "context_management: Extra inputs are not permitted";
/** Narzędzia, których stare wyniki mikrokompakcja czyści (pierwowzór: `cOe`). */
const COMPACTABLE_TOOLS = new Set(["Read", "Bash", "PowerShell", "SearchContent", "SearchFile", "SearchWeb", "Fetch", "Edit", "Write"]);
const RESULTS_DIRECTORY = "tool-results";
/** Źródła żądań pobocznych (streszczenie kompakcji, wyciąg pamięci) nie dostają edycji, jak w pierwowzorze. */
const AUXILIARY_SOURCES = new Set(["compact", "extract_memories"]);

/** Modele, które odrzuciły edycję, nie dostają jej do końca procesu (pierwowzór: `modelsThatRefusedTheEdit`). */
const refusedModels = new Set<string>();

/** To tryb czyszczenia wyników narzędzi: włączony, obserwacyjny albo wyłączony. */
type ClearingMode = "on" | "shadow" | "off";
/** To pojedyncze zdarzenie strumienia odpowiedzi modelu. */
type StreamEnvelope = MessageStreamResult extends AsyncIterable<infer Event> ? Event : never;
/** To funkcja otwierająca strumień odpowiedzi modelu dla podanych parametrów żądania. */
type OpenStream = (params: MessageCreateParams) => MessageStreamResult;

/** To zależności zarządzania kontekstem: środowisko, historia, źródło czasu, katalog sesji oraz kanały zdarzeń. */
interface ContextManagementOptions {
  env: EnvSource;
  history: MessageParam[];
  now(): number;
  /** Katalog sesji; pełne treści wyczyszczonych wyników trafiają do jego podkatalogu `tool-results`. */
  directory(): string;
  record(type: string, payload: Record<string, unknown>): void;
  notify(text: string): void;
  /** To czas ostatniej odpowiedzi modelu z wczytanej sesji. */
  lastReplyAt: number | undefined;
}

/** To interfejs zarządzania kontekstem rozmowy: krok przed żądaniem, dekoracja żądania, wysyłka i reakcja na kompakcję. */
interface ContextManagement {
  /** Krok przed żądaniem tury: wykrycie powrotu po bezczynności i mikrokompakcja, gdy edycja serwera jest niedostępna. */
  beforeRequest(model: string): void;
  /** Pole `context_management` i beta w żądaniu tury po powrocie; pozostałe źródła żądań zostają bez zmian. */
  decorate(params: MessageCreateParams, hint?: { querySource?: string }): MessageCreateParams;
  send(params: MessageCreateParams, open: OpenStream): MessageStreamResult;
  /** Kompakcja zastępuje historię, więc stan powrotu wygasa. */
  compacted(): void;
}

/** To opis powrotu z bezczynności: liczba sekund bezczynności poprzedzającej bieżące żądanie. */
interface IdleReturn {
  readonly idleSeconds: number;
}

function clearingMode(value: string): ClearingMode {
  return value === "shadow" || value === "off" ? value : "on";
}

function blocksOf(content: MessageParam["content"]): ContentBlockParam[] {
  return typeof content === "string" ? [] : content;
}

/** Narzędzia z wynikiem innym niż tekst są wyłączone z edycji, jak w pierwowzorze. */
function excludedTools(history: readonly MessageParam[]): string[] {
  const names = new Map<string, string>();
  const excluded = new Set<string>();
  for (const message of history)
    for (const block of blocksOf(message.content)) {
      if (block.type === "tool_use") names.set(block.id, block.name);
      if (block.type !== "tool_result" || typeof block.content === "string") continue;
      const name = names.get(block.tool_use_id);
      if (name !== undefined && (block.content ?? []).some((part) => part.type !== "text")) excluded.add(name);
    }
  return [...excluded].sort();
}

function clearingEdits(params: MessageCreateParams, history: readonly MessageParam[], env: EnvSource): ContextEdit[] {
  const keys = readGroup(TOOL_CLEARING, env);
  const edits: ContextEdit[] = [];
  if (params.thinking !== undefined && params.thinking.type !== "disabled") edits.push({ type: "clear_thinking_20251015", keep: "all" });
  edits.push({
    type: "clear_tool_uses_20250919",
    trigger: { type: "tool_uses", value: keys.TOOL_CLEARING_KEEP + TRIGGER_MARGIN },
    keep: { type: "tool_uses", value: keys.TOOL_CLEARING_KEEP },
    clear_at_least: { type: "input_tokens", value: keys.TOOL_CLEARING_CLEAR_AT_LEAST_TOKENS },
    exclude_tools: excludedTools(history),
  });
  return edits;
}

function withEdits(params: MessageCreateParams, edits: ContextEdit[]): MessageCreateParams {
  const betas = [...new Set([...(params.betas ?? []), CONTEXT_MANAGEMENT_BETA])];
  return { ...params, context_management: { edits }, betas };
}

/** Zdejmuje edycje wskazanego rodzaju; bez pozostałych edycji znika pole i beta. */
function withoutEdits(params: MessageCreateParams, drop: (edit: ContextEdit) => boolean): MessageCreateParams {
  const edits = (params.context_management?.edits ?? []).filter((edit) => !drop(edit));
  if (edits.length > 0) return { ...params, context_management: { edits } };
  const { context_management: _field, betas, ...rest } = params;
  const kept = (betas ?? []).filter((beta) => beta !== CONTEXT_MANAGEMENT_BETA);
  return kept.length > 0 ? { ...rest, betas: kept } : rest;
}

/** `refs` zastępują treść bloków `tool_result`, a `delivered` treść wyników narzędzi natywnych w doręczeniach. */
interface ClearedResults {
  readonly clearedIds: ReadonlySet<string>;
  readonly refs: ReadonlyMap<string, string>;
  readonly delivered: ReadonlyMap<string, string>;
}

/** To próg, zachowane wywołania i zakres czyszczenia: wszystkie wyniki albo tylko treści doręczeń. */
interface ClearingPolicy {
  readonly keepRecent: number;
  readonly minSavedTokens: number;
  readonly deliveredOnly: boolean;
  readonly minToolUses: number;
}

/** Te same wyniki wyczyszczone w kopii wiadomości żądania; pozostałe pola bloków zostają. */
function clearedMessages(messages: MessageParam[], cleared: ClearedResults): MessageParam[] {
  const next = applyMicrocompact(messages.map(toConversation), cleared.clearedIds, cleared.refs).map((message, index) => fromConversation(message, messages[index]!));
  if (cleared.delivered.size === 0) return next;
  const copies = next.map((message) => (typeof message.content === "string" ? message : { ...message, content: [...message.content] }));
  replaceDelivered(copies, cleared.delivered);
  return copies;
}

/** Do planu treść wyniku pracy natywnej zastępuje potwierdzenie w `tool_result`, więc rozmiar i stan wyczyszczenia odpowiadają doręczeniu. */
function planningView(history: readonly MessageParam[], delivered: ReadonlyMap<string, DeliveredResult>): ConversationMessage[] {
  return history.map((message) => {
    if (typeof message.content === "string" || delivered.size === 0) return toConversation(message);
    const content = message.content.map((block) => (block.type === "tool_result" && delivered.has(block.tool_use_id) ? { ...block, content: delivered.get(block.tool_use_id)!.text } : block));
    return toConversation({ ...message, content });
  });
}

function toConversation(message: MessageParam): ConversationMessage {
  return { type: message.role, message: { content: message.content as string | readonly CoreBlock[] } };
}

function fromConversation(message: ConversationMessage, original: MessageParam): MessageParam {
  const content = message.message?.content;
  return content === undefined || content === original.content ? original : { ...original, content: content as MessageParam["content"] };
}

function failureKind(failure: unknown): "strategy" | "field" | undefined {
  if (!(failure instanceof ApiError) || failure.status !== 400) return undefined;
  if (STRATEGY_REFUSAL.test(failure.message)) return "strategy";
  return failure.message.includes(FIELD_REJECTION) ? "field" : undefined;
}

/**
 * Strumień ponawiany po błędzie sprzed pierwszego zdarzenia, gdy `recover` zwraca nowe parametry;
 * po pełnym odczycie wywołuje `done`.
 */
function retryingStream(first: MessageCreateParams, open: OpenStream, recover: (failure: unknown, params: MessageCreateParams) => MessageCreateParams | undefined, done: () => void): MessageStreamResult {
  let params = first;
  let current = open(first);
  let consumed = false;
  const events = async function* (): AsyncGenerator<StreamEnvelope> {
    consumed = true;
    for (;;) {
      let yielded = false;
      try {
        for await (const event of current) {
          yielded = true;
          yield event;
        }
        done();
        return;
      } catch (failure) {
        const next = yielded ? undefined : recover(failure, params);
        if (next === undefined) throw failure;
        params = next;
        current = open(next);
      }
    }
  };
  const stream: MessageStreamResult = {
    [Symbol.asyncIterator]: events,
    async finalMessage() {
      if (!consumed) for await (const _event of stream) void _event;
      return current.finalMessage();
    },
    get requestId() {
      return current.requestId;
    },
  };
  return stream;
}

function persistedReference(path: string): string {
  return `<persisted-output>Tool result saved to: ${path}\n\nUse Read to view</persisted-output>`;
}

/**
 * Tworzy obiekt zarządzania kontekstem rozmowy dla jednej sesji. Obiekt wykrywa powrót z bezczynności
 * przed żądaniem, dekoruje żądanie tury edycją serwera, obsługuje jej odrzucenie z ponowieniem oraz
 * wykonuje mikrokompakcję historii po stronie klienta, gdy edycja serwera jest niedostępna.
 *
 * @param options Zależności zarządzania kontekstem obejmujące środowisko, historię oraz kanały zdarzeń.
 * @returns Interfejs zarządzania kontekstem rozmowy.
 */
function createContextManagement(options: ContextManagementOptions): ContextManagement {
  const history = options.history;
  let lastReplyAt = options.lastReplyAt;
  let returned: IdleReturn | undefined;
  let fieldRejected = false;
  const mode = (): ClearingMode => clearingMode(readGroup(TOOL_CLEARING, options.env).TOOL_CLEARING);
  const editAvailable = (model: string): boolean => mode() === "on" && !fieldRejected && !refusedModels.has(model);

  /** Pełne treści wyczyszczonych wyników zostają w katalogu sesji; błąd zapisu daje tekst zastępczy pierwowzoru. */
  const persist = (texts: ReadonlyMap<string, string>): Map<string, string> => {
    const refs = new Map<string, string>();
    const directory = join(options.directory(), RESULTS_DIRECTORY);
    for (const [id, text] of texts) {
      try {
        mkdirSync(directory, { recursive: true, mode: 0o700 });
        const path = join(directory, id.replace(/[^\w-]/g, "_") + ".txt");
        writeFileSync(path, text, { mode: 0o600 });
        refs.set(id, persistedReference(path));
      } catch {
        continue;
      }
    }
    return refs;
  };

  const resultTexts = (ids: ReadonlySet<string>): Map<string, string> => {
    const texts = new Map<string, string>();
    for (const message of history)
      for (const block of blocksOf(message.content))
        if (block.type === "tool_result" && ids.has(block.tool_use_id) && typeof block.content === "string") texts.set(block.tool_use_id, block.content);
    return texts;
  };

  /** Wiadomości zachowują tożsamość obiektów, więc zapis transkryptu nie dopisuje ich ponownie. */
  const microcompact = (policy: ClearingPolicy): ClearedResults | undefined => {
    const config = resolveCoreConfig(options.env);
    const delivered = deliveredResults(history);
    const view = planningView(history, delivered);
    const isCompactable = (name: string, id: string): boolean => COMPACTABLE_TOOLS.has(name) && (!policy.deliveredOnly || delivered.has(id));
    if (toolUseIds(view, isCompactable).length < policy.minToolUses) return undefined;
    const plan = planMicrocompact(view, { keepRecent: policy.keepRecent, minSavedTokens: policy.minSavedTokens, imageTokens: config.microcompactImageTokens, isCompactable });
    if (plan === null) return undefined;
    const classic = new Set([...plan.clearedIds].filter((id) => !delivered.has(id)));
    const native = new Map([...plan.clearedIds].flatMap((id) => (delivered.has(id) ? [[id, delivered.get(id)!.text] as const] : [])));
    const cleared: ClearedResults = { clearedIds: classic, refs: persist(resultTexts(classic)), delivered: persist(native) };
    const next = applyMicrocompact(history.map(toConversation), cleared.clearedIds, cleared.refs);
    next.forEach((message, index) => {
      const content = message.message?.content;
      if (content !== undefined && content !== history[index]!.content) history[index]!.content = content as MessageParam["content"];
    });
    replaceDelivered(history, cleared.delivered);
    const payload = { toolsCleared: plan.clearedIds.size, toolsKept: plan.keptIds.size, keepRecent: policy.keepRecent, tokensSaved: plan.tokensSaved, trigger: "idle" };
    options.record("context.microcompact", native.size === 0 ? payload : { ...payload, deliveredCleared: native.size });
    return cleared;
  };

  const localPolicy = (): ClearingPolicy => {
    const config = resolveCoreConfig(options.env);
    return { keepRecent: config.microcompactKeepRecent, minSavedTokens: config.microcompactMinSavedTokens, deliveredOnly: false, minToolUses: 0 };
  };

  /** Doręczenia czyści klient według reguł edycji serwera: próg wywołań, liczba zachowanych i minimalna oszczędność. */
  const deliveredPolicy = (): ClearingPolicy => {
    const keys = readGroup(TOOL_CLEARING, options.env);
    return { keepRecent: keys.TOOL_CLEARING_KEEP, minSavedTokens: keys.TOOL_CLEARING_CLEAR_AT_LEAST_TOKENS, deliveredOnly: true, minToolUses: keys.TOOL_CLEARING_KEEP + TRIGGER_MARGIN };
  };

  const onReturn = (model: string, idle: IdleReturn): void => {
    const current = mode();
    if (current === "shadow") {
      const edits = clearingEdits({ model, max_tokens: 0, messages: history }, history, options.env);
      options.record("context.tool_clearing", { mode: current, model, idleSeconds: idle.idleSeconds, edits });
      return;
    }
    if (editAvailable(model)) {
      returned = idle;
      options.record("context.tool_clearing", { mode: current, model, idleSeconds: idle.idleSeconds });
      microcompact(deliveredPolicy());
      return;
    }
    microcompact(localPolicy());
  };

  const recover = (failure: unknown, params: MessageCreateParams): MessageCreateParams | undefined => {
    const kind = params.context_management === undefined ? undefined : failureKind(failure);
    if (kind === undefined) return undefined;
    options.record("context.tool_clearing.refused", { model: params.model, kind });
    if (kind === "strategy") {
      refusedModels.add(params.model);
      options.notify(`The API does not support clear_tool_uses_20250919 on ${params.model}. Code CLI stops sending it to that model until the process ends and clears old tool results on its own after idle periods.`);
    } else fieldRejected = true;
    returned = undefined;
    const cleared = microcompact(localPolicy());
    const next = kind === "field" ? withoutEdits(params, () => true) : withoutEdits(params, (edit) => edit.type === "clear_tool_uses_20250919");
    if (cleared === undefined || params.messages === history) return next;
    return { ...next, messages: clearedMessages(params.messages, cleared) };
  };

  return {
    beforeRequest(model) {
      const now = options.now();
      if (lastReplyAt === undefined || now - lastReplyAt <= readGroup(TOOL_CLEARING, options.env).TOOL_CLEARING_IDLE_SECONDS * 1000) return;
      const idle = { idleSeconds: Math.round((now - lastReplyAt) / 1000) };
      lastReplyAt = now;
      onReturn(model, idle);
    },
    decorate(params, hint = {}) {
      if (returned === undefined || AUXILIARY_SOURCES.has(hint.querySource ?? "") || !editAvailable(params.model)) return params;
      return withEdits(params, clearingEdits(params, history, options.env));
    },
    send(params, open) {
      return retryingStream(params, open, recover, () => (lastReplyAt = options.now()));
    },
    compacted() {
      returned = undefined;
    },
  };
}

export { CONTEXT_MANAGEMENT_BETA, TOOL_CLEARING, createContextManagement };
export type { ClearingMode, ContextManagement, ContextManagementOptions };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
