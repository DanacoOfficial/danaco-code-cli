// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/sdk/src/message-accumulator.ts
// Responsibility:   moduł składa migawkę wiadomości ze zdarzeń strumienia zgodnie z regułami protokołu, obejmującymi kolejność zdarzeń, stosowanie delt bloków oraz kopiowanie zużycia, a następnie udostępnia emiter zdarzeń pochodnych wraz z finalną wiadomością i tekstem.
// Dependencies:     sektor współdzielony (sygnał), typy wiadomości, scalanie zużycia z sektora pamięci podręcznej, typy zdarzeń strumienia, parser częściowego JSON oraz hierarchia błędów.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { DanacoError, createSignal } from "@danaco-code-cli/shared/index.ts";
import type { Signal } from "@danaco-code-cli/shared/index.ts";
import type { ContentBlock, Message, Usage } from "./types.ts";
import { mergeUsageFrame } from "./usage.ts";
import type { ContentDelta, StreamEvent } from "./stream-events.ts";
import { parsePartialJson } from "./partial-json.ts";
import { AbortError, isAbortLike } from "./errors.ts";
import { clientModel } from "./keys.ts";

/** Błąd: strumień zakończył się bez wiadomości asystenta. */
const NO_MESSAGE_MESSAGE = "stream ended without producing a Message with role=assistant";

/** Błąd: finalna wiadomość nie ma bloku tekstowego. */
const NO_TEXT_MESSAGE = "stream ended without producing a content block with type=text";

/** To błąd: finalizacja po zakończeniu strumienia. */
const ENDED_MESSAGE = "stream has ended, this shouldn't happen";

/** Błąd: żądanie zakończyło się bez żadnego fragmentu. */
const NO_CHUNKS_MESSAGE = "request ended without sending any chunks";

/** To pole bufora częściowego JSON na bloku narzędzia (nieenumerowalne). */
const JSON_BUFFER = "__json_buf";

/** To komunikat błędu parsowania wejścia narzędzia. */
function toolJsonErrorMessage(error: unknown, buffer: string): string {
  const reason = error instanceof Error ? error.message : String(error);
  return `Unable to parse tool parameter JSON from model. Please retry your request or adjust your prompt. Error: ${reason}. JSON: ${buffer}`;
}

/** To migawka składanej wiadomości z polami beta kopiowanymi warunkowo. */
type Snapshot = Omit<Message, "model_upstream"> & {
  stop_details?: unknown;
  container?: unknown;
  context_management?: unknown;
  input_transformations?: unknown;
};

/** To blok z buforem częściowego JSON (pole nieenumerowalne). */
type ToolBlock = ContentBlock & { [JSON_BUFFER]?: string; input?: Record<string, unknown> };

/** Zwraca prawdę dla bloków, których wejście powstaje z delt częściowego JSON. */
function hasJsonInput(block: ContentBlock | undefined): block is ToolBlock {
  return block !== undefined && (block.type === "tool_use" || (block as { type: string }).type === "server_tool_use" || (block as { type: string }).type === "mcp_tool_use");
}

/**
 * Buduje nowy blok narzędzia z buforem JSON jako polem nieenumerowalnym i leniwym, jednorazowo
 * liczonym getterem `input` (pusty bufor daje pusty obiekt).
 */
function withJsonBuffer(block: ToolBlock, buffer: string): ToolBlock {
  const copy: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(block)) if (key !== "input") copy[key] = value;
  Object.defineProperty(copy, JSON_BUFFER, { value: buffer, enumerable: false, writable: true, configurable: true });
  let cached: Record<string, unknown> | undefined;
  Object.defineProperty(copy, "input", {
    enumerable: true,
    configurable: true,
    get: () => {
      if (cached === undefined) cached = (buffer ? parsePartialJson(buffer) : {}) as Record<string, unknown>;
      return cached;
    },
  });
  return copy as unknown as ToolBlock;
}

/** Zastosowanie delty do bloku; blok brakujący albo niezgodnego typu zostaje bez zmian. */
function applyDelta(block: ContentBlock | undefined, delta: ContentDelta): ContentBlock | undefined {
  if (!block) return block;
  switch (delta.type) {
    case "text_delta":
      return block.type === "text" ? { ...block, text: (block.text || "") + delta.text } : block;
    case "citations_delta":
      return block.type === "text" ? { ...block, citations: [...(block.citations ?? []), delta.citation] } : block;
    case "input_json_delta":
      return hasJsonInput(block) ? withJsonBuffer(block, (block[JSON_BUFFER] || "") + delta.partial_json) : block;
    case "thinking_delta":
      return block.type === "thinking" ? { ...block, thinking: block.thinking + delta.thinking } : block;
    case "signature_delta":
      return block.type === "thinking" ? { ...block, signature: delta.signature } : block;
    case "compaction_delta": {
      if ((block as { type: string }).type !== "compaction") return block;
      const next = { ...(block as unknown as Record<string, unknown>), content: delta.content } as Record<string, unknown>;
      if ("encrypted_content" in delta) next.encrypted_content = delta.encrypted_content;
      return next as unknown as ContentBlock;
    }
    default:
      return block;
  }
}

/**
 * Sprowadza nazwę modelu w zdarzeniu `message_start` i w bloku `fallback` do aliasu klienta, zanim zdarzenie trafi do
 * migawki i do odbiorców strumienia; pozostałe zdarzenia wracają bez zmian.
 */
function withClientModel(event: StreamEvent): StreamEvent {
  if (event.type === "message_start") {
    const model = clientModel(event.message.model);
    return model === event.message.model ? event : { ...event, message: { ...event.message, model } };
  }
  if (event.type === "content_block_start") {
    const block = event.content_block as ContentBlock & { to?: { model: string } };
    if ((block as { type: string }).type !== "fallback" || block.to === undefined) return event;
    const model = clientModel(block.to.model);
    return model === block.to.model ? event : { ...event, content_block: { ...block, to: { ...block.to, model } } as unknown as ContentBlock };
  }
  return event;
}

/**
 * `message_start` ustawia migawkę (drugi w rzędzie jest błędem kolejności), inne zdarzenie przed
 * startem jest błędem, blok `fallback` zmienia model. `message_delta` scala zużycie przez
 * `mergeUsageFrame` (maksimum liczników), pozostałe pola zużycia kopiuje, gdy różne od null.
 */
function reduceSnapshot(snapshot: Snapshot | undefined, event: StreamEvent, onToolJsonError: (message: string) => void): Snapshot | undefined {
  if (event.type === "message_start") {
    if (snapshot) throw new DanacoError("STREAM_ORDER", `Unexpected event order, got ${event.type} before receiving "message_stop"`);
    return { ...event.message, content: [...event.message.content] };
  }
  if (!snapshot) throw new DanacoError("STREAM_ORDER", `Unexpected event order, got ${event.type} before "message_start"`);
  switch (event.type) {
    case "message_stop":
    case "ping":
    case "error":
      return snapshot;
    case "content_block_start": {
      const block = { ...event.content_block } as ContentBlock & { to?: { model: string } };
      snapshot.content.push(block);
      if ((block as { type: string }).type === "fallback" && block.to) snapshot.model = block.to.model;
      return snapshot;
    }
    case "content_block_delta": {
      const current = snapshot.content.at(event.index);
      const next = applyDelta(current, event.delta);
      if (next !== undefined) snapshot.content[event.index] = next;
      return snapshot;
    }
    case "content_block_stop": {
      const block = snapshot.content.at(event.index) as ToolBlock | undefined;
      if (block && hasJsonInput(block) && JSON_BUFFER in block) {
        const buffer = block[JSON_BUFFER] ?? "";
        let input: Record<string, unknown>;
        try {
          input = block.input ?? {};
        } catch (error) {
          input = {};
          onToolJsonError(toolJsonErrorMessage(error, buffer));
        }
        Object.defineProperty(block, "input", { value: input, enumerable: true, configurable: true, writable: true });
      }
      return snapshot;
    }
    case "message_delta": {
      snapshot.stop_reason = event.delta.stop_reason;
      snapshot.stop_sequence = event.delta.stop_sequence;
      snapshot.stop_details = event.delta.stop_details;
      snapshot.usage = mergeUsageFrame(snapshot.usage, event.usage as Partial<Usage>);
      if (event.delta.container != null) snapshot.container = event.delta.container;
      if (event.context_management != null) snapshot.context_management = event.context_management;
      if (event.input_transformations != null) snapshot.input_transformations = event.input_transformations;
      const usage = event.usage as Record<string, unknown>;
      for (const field of ["iterations", "fallback_credit", "output_tokens_details"])
        if (usage[field] != null) (snapshot.usage as unknown as Record<string, unknown>)[field] = usage[field];
      return snapshot;
    }
  }
}

/** To nazwy zdarzeń emitera i argumenty ich słuchaczy. */
interface MessageStreamEvents {
  streamEvent: [StreamEvent, Snapshot | undefined];
  text: [string, string];
  citation: [unknown, unknown[]];
  inputJson: [string, unknown];
  thinking: [string, string];
  signature: [string];
  compaction: [unknown];
  message: [Message];
  contentBlock: [ContentBlock];
  connect: [];
  finalMessage: [Message];
  end: [];
  abort: [AbortError];
  error: [DanacoError];
}

/** To nazwa zdarzenia emitera. */
type MessageStreamEventName = keyof MessageStreamEvents;

/**
 * Emiter strumienia wiadomości: przyjmuje zdarzenia, utrzymuje migawkę i listę odebranych
 * wiadomości, emituje zdarzenia pochodne, a po zakończeniu finalną wiadomość. Błąd przerwania
 * staje się zdarzeniem `abort`, inne błędy zdarzeniem `error` (`DanacoError` z przyczyną).
 */
class MessageStream {
  readonly messages: Snapshot[] = [];
  readonly receivedMessages: Message[] = [];
  readonly controller: AbortController;
  #snapshot: Snapshot | undefined;
  #ended = false;
  #errored = false;
  #aborted = false;
  #consumed = false;
  #listeners = new Map<MessageStreamEventName, Array<{ listener: (...args: never[]) => void; once: boolean }>>();
  #resolveEnd!: () => void;
  #rejectEnd!: (error: unknown) => void;
  readonly #endPromise: Promise<void>;
  readonly #modelUpstream: (model: string) => string;
  constructor(modelUpstream: (model: string) => string, controller: AbortController = new AbortController()) {
    this.#modelUpstream = modelUpstream;
    this.controller = controller;
    this.#endPromise = new Promise<void>((resolve, reject) => {
      this.#resolveEnd = resolve;
      this.#rejectEnd = reject;
    });
    this.#endPromise.catch(() => {});
  }
  get currentMessage(): Snapshot | undefined {
    return this.#snapshot;
  }
  get ended(): boolean {
    return this.#ended;
  }
  get errored(): boolean {
    return this.#errored;
  }
  get aborted(): boolean {
    return this.#aborted;
  }

  on<K extends MessageStreamEventName>(name: K, listener: (...args: MessageStreamEvents[K]) => void): this {
    this.#list(name).push({ listener: listener as (...args: never[]) => void, once: false });
    return this;
  }
  once<K extends MessageStreamEventName>(name: K, listener: (...args: MessageStreamEvents[K]) => void): this {
    this.#list(name).push({ listener: listener as (...args: never[]) => void, once: true });
    return this;
  }
  off<K extends MessageStreamEventName>(name: K, listener: (...args: MessageStreamEvents[K]) => void): this {
    const list = this.#list(name);
    const index = list.findIndex((entry) => entry.listener === listener);
    if (index !== -1) list.splice(index, 1);
    return this;
  }
  /**
   * Obietnica pierwszego wystąpienia zdarzenia; dla zdarzeń innych niż `error` błąd ją odrzuca.
   */
  emitted<K extends MessageStreamEventName>(name: K): Promise<MessageStreamEvents[K]> {
    this.#consumed = true;
    return new Promise((resolve, reject) => {
      if (name !== "error") this.once("error", reject);
      this.once(name, ((...args: MessageStreamEvents[K]) => resolve(args)) as never);
    });
  }
  /** Czeka na zakończenie strumienia. */
  async done(): Promise<void> {
    this.#consumed = true;
    await this.#endPromise;
  }
  /** Finalna wiadomość po zakończeniu; brak wiadomości asystenta zgłasza błąd dosłowny. */
  async finalMessage(): Promise<Message> {
    await this.done();
    const last = this.receivedMessages.at(-1);
    if (!last) throw new DanacoError("STREAM_EMPTY", NO_MESSAGE_MESSAGE);
    return last;
  }
  /**
   * Finalny tekst: bloki tekstowe ostatniej wiadomości połączone spacją; brak bloków zgłasza błąd
   * dosłowny.
   */
  async finalText(): Promise<string> {
    await this.done();
    const last = this.receivedMessages.at(-1);
    if (!last) throw new DanacoError("STREAM_EMPTY", NO_MESSAGE_MESSAGE);
    const texts = last.content.filter((block): block is Extract<ContentBlock, { type: "text" }> => block.type === "text");
    if (texts.length === 0) throw new DanacoError("STREAM_NO_TEXT", NO_TEXT_MESSAGE);
    return texts.map((block) => block.text).join(" ");
  }
  abort(): void {
    this.controller.abort();
  }
  /** Zgłasza nawiązanie połączenia (emituje `connect`, jeśli strumień nie zakończył się). */
  connected(): void {
    if (!this.#ended) this.#emit("connect");
  }

  /** Przyjmuje jedno zdarzenie strumienia i emituje zdarzenia pochodne. */
  push(received: StreamEvent): void {
    if (this.#ended) return;
    const event = withClientModel(received);
    const snapshot = reduceSnapshot(this.#snapshot, event, (message) => this.fail(new DanacoError("STREAM_TOOL_INPUT", message)));
    this.#snapshot = snapshot;
    this.#emit("streamEvent", event, snapshot);
    switch (event.type) {
      case "content_block_delta": {
        const block = snapshot?.content.at(-1);
        const delta = event.delta;
        if (delta.type === "text_delta" && block?.type === "text") this.#emit("text", delta.text, block.text || "");
        if (delta.type === "citations_delta" && block?.type === "text") this.#emit("citation", delta.citation, block.citations ?? []);
        if (delta.type === "input_json_delta" && hasJsonInput(block) && this.#list("inputJson").length > 0) {
          try {
            this.#emit("inputJson", delta.partial_json, (block as ToolBlock).input);
          } catch (error) {
            this.fail(new DanacoError("STREAM_TOOL_INPUT", toolJsonErrorMessage(error, (block as ToolBlock)[JSON_BUFFER] ?? "")));
          }
        }
        if (delta.type === "thinking_delta" && block?.type === "thinking") this.#emit("thinking", delta.thinking, block.thinking);
        if (delta.type === "signature_delta" && block?.type === "thinking") this.#emit("signature", block.signature);
        if (delta.type === "compaction_delta" && (block as { type: string } | undefined)?.type === "compaction" && (block as { content?: unknown }).content)
          this.#emit("compaction", (block as { content?: unknown }).content);
        break;
      }
      case "content_block_stop": {
        const block = snapshot?.content.at(-1);
        if (block) this.#emit("contentBlock", block);
        break;
      }
      case "message_stop": {
        if (snapshot) {
          this.messages.push(snapshot);
          const message: Message = { ...snapshot, model_upstream: this.#modelUpstream(snapshot.model) };
          this.receivedMessages.push(message);
          this.#emit("message", message);
        }
        break;
      }
      default:
        break;
    }
  }

  /** Kończy strumień normalnie: emituje `finalMessage` (gdy istnieje) i `end`. */
  finish(): void {
    if (this.#ended) return;
    const last = this.receivedMessages.at(-1);
    if (last) this.#emit("finalMessage", last);
    this.#ended = true;
    this.#resolveEnd();
    this.#emit("end");
  }

  /** Zwraca i czyści migawkę; po zakończeniu strumienia albo bez fragmentów zgłasza błąd. */
  finalizeSnapshot(): Snapshot {
    if (this.#ended) throw new DanacoError("STREAM_ENDED", ENDED_MESSAGE);
    const snapshot = this.#snapshot;
    if (!snapshot) throw new DanacoError("STREAM_NO_CHUNKS", NO_CHUNKS_MESSAGE);
    this.#snapshot = undefined;
    return snapshot;
  }

  /**
   * Zgłasza błąd strumienia: przerwanie staje się `abort`, inne błędy `error`; obie ścieżki
   * kończą strumień.
   */
  fail(error: unknown): void {
    if (this.#ended) return;
    if (isAbortLike(error) || error instanceof AbortError) {
      this.#aborted = true;
      this.#ended = true;
      const abortError = error instanceof AbortError ? error : new AbortError();
      this.#rejectEnd(abortError);
      this.#emit("abort", abortError);
      this.#emit("end");
      return;
    }
    const wrapped = error instanceof DanacoError ? error : new DanacoError("STREAM_ERROR", error instanceof Error ? error.message : String(error), { cause: error });
    this.#errored = true;
    this.#ended = true;
    this.#rejectEnd(wrapped);
    this.#emit("error", wrapped);
    this.#emit("end");
  }

  /**
   * Iterator zdarzeń: kolejka zdarzeń i oczekujących; koniec zamyka, błąd lub przerwanie odrzuca
   * oczekujących.
   */
  [Symbol.asyncIterator](): AsyncIterator<StreamEvent> {
    const queue: StreamEvent[] = [];
    const waiting: Array<{ resolve: (result: IteratorResult<StreamEvent>) => void; reject: (error: unknown) => void }> = [];
    let finished = false;
    this.on("streamEvent", (event) => {
      const waiter = waiting.shift();
      if (waiter) waiter.resolve({ value: event, done: false });
      else queue.push(event);
    });
    const settle = (error?: unknown): void => {
      finished = true;
      for (const waiter of waiting.splice(0)) (error === undefined ? waiter.resolve({ value: undefined, done: true }) : waiter.reject(error));
    };
    this.on("end", () => settle());
    this.on("abort", (error) => settle(error));
    this.on("error", (error) => settle(error));
    return {
      next: () => {
        const event = queue.shift();
        if (event) return Promise.resolve({ value: event, done: false });
        if (finished) return Promise.resolve({ value: undefined, done: true });
        return new Promise((resolve, reject) => waiting.push({ resolve, reject }));
      },
      return: () => {
        this.abort();
        return Promise.resolve({ value: undefined, done: true });
      },
    };
  }

  #list<K extends MessageStreamEventName>(name: K): Array<{ listener: (...args: never[]) => void; once: boolean }> {
    let list = this.#listeners.get(name);
    if (!list) {
      list = [];
      this.#listeners.set(name, list);
    }
    return list;
  }
  #emit<K extends MessageStreamEventName>(name: K, ...args: MessageStreamEvents[K]): void {
    const list = this.#list(name);
    const current = [...list];
    this.#listeners.set(name, list.filter((entry) => !entry.once));
    for (const entry of current) (entry.listener as (...values: MessageStreamEvents[K]) => void)(...args);
    if ((name === "error" || name === "abort") && current.length === 0 && !this.#consumed) this.#unhandled = true;
  }
  #unhandled = false;
  /**
   * Prawda, gdy błąd albo przerwanie nie miały słuchacza ani konsumenta; w takim przypadku
   * obietnica jest odrzucana.
   */
  get unhandled(): boolean {
    return this.#unhandled;
  }
}

/** To sygnały akumulatora: tekst, wejście narzędzia, myślenie i każde zdarzenie. */
interface AccumulatorSignals {
  text: Signal<[string, string]>;
  inputJson: Signal<[string, unknown]>;
  thinking: Signal<[string, string]>;
  event: Signal<[StreamEvent]>;
}

/** Akumulator nad emiterem: przyjmuje zdarzenia i zwraca finalną wiadomość albo tekst. */
class MessageAccumulator {
  readonly signals: AccumulatorSignals = { text: createSignal(), inputJson: createSignal(), thinking: createSignal(), event: createSignal() };
  readonly stream: MessageStream;
  #lastError: DanacoError | null = null;
  constructor(modelUpstream: (model: string) => string) {
    this.stream = new MessageStream(modelUpstream);
    this.stream.on("text", (delta, text) => this.signals.text.emit(delta, text));
    this.stream.on("inputJson", (delta, input) => this.signals.inputJson.emit(delta, input));
    this.stream.on("thinking", (delta, text) => this.signals.thinking.emit(delta, text));
    this.stream.on("streamEvent", (event) => this.signals.event.emit(event));
    this.stream.on("error", (error) => {
      this.#lastError = error;
    });
  }
  get current(): Snapshot | null {
    return this.stream.currentMessage ?? null;
  }
  /** Przyjmuje zdarzenie; zdarzenie błędu ze strumienia zgłasza `DanacoError` z typem błędu. */
  push(event: StreamEvent): Snapshot | null {
    if (event.type === "error") throw new DanacoError(`STREAM_${event.error.type}`, event.error.message);
    this.stream.push(event);
    if (this.#lastError) throw this.#lastError;
    return this.current;
  }
  /** Finalna wiadomość z ostatniego `message_stop`; brak zgłasza błąd dosłowny. */
  finalMessage(): Message {
    const last = this.stream.receivedMessages.at(-1);
    if (!last) throw new DanacoError("STREAM_EMPTY", NO_MESSAGE_MESSAGE);
    return last;
  }
  /** Finalny tekst z bloków tekstowych połączonych spacją; brak bloków zgłasza błąd dosłowny. */
  finalText(): string {
    const texts = this.finalMessage().content.filter((block): block is Extract<ContentBlock, { type: "text" }> => block.type === "text");
    if (texts.length === 0) throw new DanacoError("STREAM_NO_TEXT", NO_TEXT_MESSAGE);
    return texts.map((block) => block.text).join(" ");
  }
}

export type { Snapshot, ToolBlock, MessageStreamEvents, MessageStreamEventName, AccumulatorSignals };
export {
  MessageStream,
  MessageAccumulator,
  reduceSnapshot,
  applyDelta,
  withJsonBuffer,
  hasJsonInput,
  toolJsonErrorMessage,
  JSON_BUFFER,
  NO_MESSAGE_MESSAGE,
  NO_TEXT_MESSAGE,
  ENDED_MESSAGE,
  NO_CHUNKS_MESSAGE,
};

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
