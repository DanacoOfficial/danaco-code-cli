// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Czyszczenie starych wyników narzędzi po powrocie z bezczynności: edycja serwera
// `clear_tool_uses_20250919` w polu `context_management` z betą, wyłączenie edycji po odrzuceniu
// przez API z ponowieniem żądania oraz mikrokompakcja historii, gdy edycja serwera jest niedostępna.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { defineGroup, readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";
import { applyMicrocompact, planMicrocompact, resolveCoreConfig } from "../core/index.ts";
import type { ContentBlock as CoreBlock, ConversationMessage } from "../core/index.ts";
import { ApiError } from "../sdk/errors.ts";
import type { MessageStreamResult } from "../sdk/messages.ts";
import type { ContentBlockParam, ContextEdit, MessageCreateParams, MessageParam } from "../sdk/types.ts";

const TOOL_CLEARING = defineGroup("CONTEXT", {
  TOOL_CLEARING: { kind: "string", fallback: "on" },
  TOOL_CLEARING_IDLE_SECONDS: { kind: "number", fallback: 3900 },
  TOOL_CLEARING_KEEP: { kind: "number", fallback: 12 },
  TOOL_CLEARING_CLEAR_AT_LEAST_TOKENS: { kind: "number", fallback: 20000 },
});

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

type ClearingMode = "on" | "shadow" | "off";
type StreamEnvelope = MessageStreamResult extends AsyncIterable<infer Event> ? Event : never;
type OpenStream = (params: MessageCreateParams) => MessageStreamResult;

interface ContextManagementOptions {
  env: EnvSource;
  history: MessageParam[];
  now(): number;
  /** Katalog sesji; pełne treści wyczyszczonych wyników trafiają do jego podkatalogu `tool-results`. */
  directory(): string;
  record(type: string, payload: Record<string, unknown>): void;
  notify(text: string): void;
  /** Czas ostatniej odpowiedzi modelu z wczytanej sesji. */
  lastReplyAt: number | undefined;
}

interface ContextManagement {
  /** Krok przed żądaniem tury: wykrycie powrotu po bezczynności i mikrokompakcja, gdy edycja serwera jest niedostępna. */
  beforeRequest(model: string): void;
  /** Pole `context_management` i beta w żądaniu tury po powrocie; pozostałe źródła żądań zostają bez zmian. */
  decorate(params: MessageCreateParams, hint?: { querySource?: string }): MessageCreateParams;
  send(params: MessageCreateParams, open: OpenStream): MessageStreamResult;
  /** Kompakcja zastępuje historię, więc stan powrotu wygasa. */
  compacted(): void;
}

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

interface ClearedResults {
  readonly clearedIds: ReadonlySet<string>;
  readonly refs: ReadonlyMap<string, string>;
}

/** Te same wyniki wyczyszczone w kopii wiadomości żądania; pozostałe pola bloków zostają. */
function clearedMessages(messages: MessageParam[], cleared: ClearedResults): MessageParam[] {
  const next = applyMicrocompact(messages.map(toConversation), cleared.clearedIds, cleared.refs);
  return next.map((message, index) => fromConversation(message, messages[index]!));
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

function createContextManagement(options: ContextManagementOptions): ContextManagement {
  const history = options.history;
  let lastReplyAt = options.lastReplyAt;
  let returned: IdleReturn | undefined;
  let fieldRejected = false;
  const mode = (): ClearingMode => clearingMode(readGroup(TOOL_CLEARING, options.env).TOOL_CLEARING);
  const editAvailable = (model: string): boolean => mode() === "on" && !fieldRejected && !refusedModels.has(model);

  /** Pełne treści wyczyszczonych wyników zostają w katalogu sesji; błąd zapisu daje tekst zastępczy pierwowzoru. */
  const persist = (clearedIds: ReadonlySet<string>): Map<string, string> => {
    const refs = new Map<string, string>();
    const directory = join(options.directory(), RESULTS_DIRECTORY);
    for (const message of history)
      for (const block of blocksOf(message.content)) {
        if (block.type !== "tool_result" || !clearedIds.has(block.tool_use_id) || typeof block.content !== "string") continue;
        try {
          if (refs.size === 0) mkdirSync(directory, { recursive: true, mode: 0o700 });
          const path = join(directory, block.tool_use_id.replace(/[^\w-]/g, "_") + ".txt");
          writeFileSync(path, block.content, { mode: 0o600 });
          refs.set(block.tool_use_id, persistedReference(path));
        } catch {
          continue;
        }
      }
    return refs;
  };

  const microcompact = (): ClearedResults | undefined => {
    const config = resolveCoreConfig(options.env);
    const plan = planMicrocompact(history.map(toConversation), {
      keepRecent: config.microcompactKeepRecent,
      minSavedTokens: config.microcompactMinSavedTokens,
      imageTokens: config.microcompactImageTokens,
      isCompactable: (name) => COMPACTABLE_TOOLS.has(name),
    });
    if (plan === null) return undefined;
    const cleared = { clearedIds: plan.clearedIds, refs: persist(plan.clearedIds) };
    history.splice(0, history.length, ...clearedMessages(history, cleared));
    options.record("context.microcompact", { toolsCleared: plan.clearedIds.size, toolsKept: plan.keptIds.size, keepRecent: config.microcompactKeepRecent, tokensSaved: plan.tokensSaved, trigger: "idle" });
    return cleared;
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
      return;
    }
    microcompact();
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
    const cleared = microcompact();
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
