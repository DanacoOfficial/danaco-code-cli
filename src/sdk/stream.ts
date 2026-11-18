// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł ogólnego strumienia odpowiedzi. Odpowiada za zamianę odpowiedzi SSE albo strumienia
// NDJSON na iterację po sparsowanych elementach, z ochroną przed ponownym użyciem, cichym
// zakończeniem po przerwaniu, przerwaniem kontrolera przy nienormalnym końcu, rozdzieleniem
// na dwa strumienie i zapisem zwrotnym jako NDJSON.

import { ApiError, isAbortLike } from "./errors.ts";
import { LineDecoder, sseFromResponse } from "./sse.ts";
import type { ServerSentEvent } from "./sse.ts";
import { isKnownEventType } from "./stream-events.ts";
import type { Logger } from "./log.ts";

// --- Komunikaty ---
/** Komunikat błędu przy ponownej iteracji po zużytym strumieniu. */
const CONSUMED_STREAM_MESSAGE = "Cannot iterate over a consumed stream, use `.tee()` to split the stream.";

/** Fabryka iteratora elementów strumienia. */
type IteratorFactory<T> = () => AsyncIterator<T>;

// --- Strumień ---
/**
 * Strumień elementów nad fabryką iteratora. Pierwsza iteracja oznacza strumień jako zużyty;
 * przerwanie podczas iteracji kończy ją cicho; iteracja zakończona inaczej niż normalnie
 * przerywa kontroler.
 */
class Stream<T> implements AsyncIterable<T> {
  readonly controller: AbortController;
  readonly #factory: IteratorFactory<T>;
  #consumed = false;
  constructor(factory: IteratorFactory<T>, controller: AbortController) {
    this.#factory = factory;
    this.controller = controller;
  }

  /**
   * Strumień zdarzeń z odpowiedzi SSE: zdarzenie `completion` i znane zdarzenia wiadomości oraz
   * sesji są parsowane jako JSON; `ping` pomijany; `error` zgłasza błąd API ze statusem pustym,
   * treścią sparsowaną albo surową i nagłówkami odpowiedzi; nieznane nazwy są ignorowane; błąd
   * parsowania jest logowany w dwóch wpisach i rzucany dalej.
   */
  static fromSSEResponse<T>(response: Response, controller: AbortController, logger?: Logger): Stream<T> {
    let consumed = false;
    async function* iterator(): AsyncGenerator<T> {
      if (consumed) throw new Error(CONSUMED_STREAM_MESSAGE);
      consumed = true;
      let finished = false;
      try {
        for await (const sse of sseFromResponse(response)) {
          if (sse.event === "completion" || isKnownEventType(sse.event)) {
            try {
              yield JSON.parse(sse.data) as T;
            } catch (error) {
              logger?.error("Could not parse message into JSON:", sse.data);
              logger?.error("From chunk:", sse.raw);
              throw error;
            }
            continue;
          }
          if (sse.event === "ping") continue;
          if (sse.event === "error") {
            let body: unknown = sse.data;
            try {
              body = JSON.parse(sse.data);
            } catch {}
            throw new ApiError(null, body, response.headers, false);
          }
        }
        finished = true;
      } catch (error) {
        if (isAbortLike(error)) return;
        throw error;
      } finally {
        if (!finished) controller.abort();
      }
    }
    return new Stream<T>(iterator, controller);
  }

  /**
   * Strumień elementów z NDJSON: każdy niepusty wiersz jest parsowany jako JSON; te same reguły
   * zużycia i przerwania.
   */
  static fromReadableStream<T>(body: ReadableStream<Uint8Array>, controller: AbortController): Stream<T> {
    let consumed = false;
    async function* iterator(): AsyncGenerator<T> {
      if (consumed) throw new Error(CONSUMED_STREAM_MESSAGE);
      consumed = true;
      let finished = false;
      const lines = new LineDecoder();
      const reader = body.getReader();
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          for (const line of lines.decode(value)) if (line) yield JSON.parse(line) as T;
        }
        for (const line of lines.flush()) if (line) yield JSON.parse(line) as T;
        finished = true;
      } catch (error) {
        if (isAbortLike(error)) return;
        throw error;
      } finally {
        reader.releaseLock();
        if (!finished) controller.abort();
      }
    }
    return new Stream<T>(iterator, controller);
  }

  /** Surowe zdarzenia serwera z odpowiedzi, bez parsowania. */
  static rawEvents(response: Response, controller: AbortController = new AbortController()): AsyncGenerator<ServerSentEvent> {
    return sseFromResponse(response, controller.signal);
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    if (this.#consumed) throw new Error(CONSUMED_STREAM_MESSAGE);
    this.#consumed = true;
    return this.#factory();
  }

  /**
   * Rozdziela strumień na dwa niezależne, dzielące kontroler, przez dwie kolejki nad jednym
   * iteratorem.
   */
  tee(): [Stream<T>, Stream<T>] {
    const left: Array<Promise<IteratorResult<T>>> = [];
    const right: Array<Promise<IteratorResult<T>>> = [];
    const source = this[Symbol.asyncIterator]();
    const makeIterator = (own: Array<Promise<IteratorResult<T>>>, other: Array<Promise<IteratorResult<T>>>): AsyncIterator<T> => ({
      next: () => {
        if (own.length === 0) {
          const result = source.next();
          own.push(result);
          other.push(result);
        }
        return own.shift() as Promise<IteratorResult<T>>;
      },
    });
    return [new Stream(() => makeIterator(left, right), this.controller), new Stream(() => makeIterator(right, left), this.controller)];
  }

  /**
   * Zapisuje elementy jako NDJSON w UTF-8; błąd iteracji trafia do strumienia, anulowanie zamyka
   * iterator.
   */
  toReadableStream(): ReadableStream<Uint8Array> {
    const encoder = new TextEncoder();
    let iterator: AsyncIterator<T> | null = null;
    return new ReadableStream<Uint8Array>({
      start: () => {
        iterator = this[Symbol.asyncIterator]();
      },
      async pull(controller) {
        try {
          const { value, done } = await (iterator as AsyncIterator<T>).next();
          if (done) return controller.close();
          controller.enqueue(encoder.encode(JSON.stringify(value) + "\n"));
        } catch (error) {
          controller.error(error);
        }
      },
      async cancel() {
        await iterator?.return?.();
      },
    });
  }
}

export type { IteratorFactory };
export { Stream, CONSUMED_STREAM_MESSAGE };
