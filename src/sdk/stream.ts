// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: stream (sektor SDK Danaco Code).
// Odpowiedzialność: moduł udostępnia strumień odpowiedzi w formacie SSE albo NDJSON jako
//   asynchroniczną iterację po sparsowanych elementach, zabezpiecza strumień przed ponownym użyciem
//   oraz umożliwia jego rozdzielenie i powtórny zapis w formacie NDJSON.
// Zależności: hierarchia błędów, dekoder SSE, rozpoznawanie typów zdarzeń oraz typ dziennika.

import { ApiError, isAbortLike } from "./errors.ts";
import { LineDecoder, sseFromResponse } from "./sse.ts";
import type { ServerSentEvent } from "./sse.ts";
import { isKnownEventType } from "./stream-events.ts";
import type { Logger } from "./log.ts";

/** Komunikat błędu zgłaszanego przy ponownej iteracji strumienia, który został już zużyty. */
const CONSUMED_STREAM_MESSAGE = "Cannot iterate over a consumed stream, use `.tee()` to split the stream.";

/** Fabryka iteratora asynchronicznego tworząca nowy iterator elementów strumienia. */
type IteratorFactory<T> = () => AsyncIterator<T>;

/** Strumień nad fabryką iteratora; pierwsza iteracja oznacza go jako zużyty, przerwanie kończy iterację cicho. */
class Stream<T> implements AsyncIterable<T> {
  readonly controller: AbortController;
  readonly #factory: IteratorFactory<T>;
  #consumed = false;
  constructor(factory: IteratorFactory<T>, controller: AbortController) {
    this.#factory = factory;
    this.controller = controller;
  }

  /**
   * Strumień zdarzeń z odpowiedzi SSE: `completion` i znane zdarzenia są parsowane jako JSON,
   * `ping` jest pomijany, `error` zgłasza błąd API, nieznane nazwy są ignorowane; błąd parsowania
   * jest logowany i rzucany dalej.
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

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
