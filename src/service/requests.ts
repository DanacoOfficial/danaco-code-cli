// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: service/requests (sektor service Danaco Code).
// Odpowiedzialność: moduł prowadzi żądania sterujące Code CLI kierowane do klienta. Wysyła żądanie
//   z identyfikatorem, oczekuje na jedną odpowiedź, dopasowuje ją do żądania po identyfikatorze,
//   wycofuje żądanie po przerwaniu oczekiwania oraz odrzuca wszystkie żądania oczekujące po zamknięciu
//   wejścia.
// Zależności: funkcja `newId` z sektora współdzielonego oraz typy wierszy protokołu `ControlCancelRow`,
//   `ControlRequestRow`, `ControlResponseRow` i `OutboundRequestBody` z modułu protokołu sektora service.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { newId } from "../shared/index.ts";
import type {
  ControlCancelRow,
  ControlRequestRow,
  ControlResponseRow,
  OutboundRequestBody,
} from "./protocol.ts";

/**
 * Błąd przerwania żądania sterującego. Nazwa błędu `AbortError` pozwala odróżnić przerwanie
 * oczekiwania od pozostałych niepowodzeń.
 */
class RequestAbortError extends Error {
  constructor(message = "") {
    super(message);
    this.name = "AbortError";
  }
}

/** Błąd przerwania żądania spowodowany zamknięciem strumienia wejściowego. */
class StreamClosedError extends RequestAbortError {}

/** Komunikat błędu dla żądań odrzuconych z powodu zamknięcia wejścia przed otrzymaniem odpowiedzi. */
const STREAM_CLOSED_BEFORE_RESPONSE = "Tool permission stream closed before response received";

/** Komunikat błędu dla żądań odrzuconych po zamknięciu strumienia wejściowego. */
const STREAM_CLOSED = "Stream closed";

/** Komunikat błędu dla żądania przerwanego sygnałem przed jego wysłaniem. */
const REQUEST_ABORTED = "Request aborted";

/** Komunikat błędu dla żądania o identyfikatorze już oczekującym na odpowiedź. */
const REQUEST_ID_PENDING = "a control request with this request_id is already pending";

/**
 * Opcje wysłania żądania sterującego. Pole `signal` pozwala przerwać oczekiwanie, pole `requestId`
 * narzuca identyfikator żądania, a pole `parse` przekształca surową odpowiedź na wynik o typie `T`.
 */
interface SendOptions<T> {
  signal?: AbortSignal;
  requestId?: string;
  parse?: (response: unknown) => T;
}

/**
 * Żądanie oczekujące na odpowiedź. Zawiera wysłany wiersz żądania, funkcje spełnienia i odrzucenia
 * obietnicy oraz opcjonalną funkcję przekształcającą odpowiedź.
 */
interface PendingRequest {
  request: ControlRequestRow<OutboundRequestBody>;
  resolve(value: unknown): void;
  reject(reason: unknown): void;
  parse: ((response: unknown) => unknown) | undefined;
}

/**
 * Kanał żądań sterujących kierowanych do klienta. Metoda `send` wysyła żądanie i zwraca obietnicę
 * odpowiedzi, metoda `receive` dopasowuje odpowiedź do żądania oczekującego, metoda `closeInput`
 * zamyka wejście i odrzuca żądania oczekujące, metoda `has` sprawdza obecność żądania, a pole `size`
 * zwraca liczbę żądań oczekujących.
 */
interface ControlRequests {
  send<T = Record<string, never>>(body: OutboundRequestBody, options?: SendOptions<T>): Promise<T>;
  receive(response: ControlResponseRow): boolean;
  closeInput(): void;
  has(requestId: string): boolean;
  readonly size: number;
}

/**
 * Zależności kanału żądań sterujących. Metoda `write` wysyła wiersz żądania albo anulowania, a
 * opcjonalna funkcja `nextId` dostarcza identyfikatory nowych żądań.
 */
interface RequestsDeps {
  write(row: ControlRequestRow<OutboundRequestBody> | ControlCancelRow): void;
  nextId?: () => string;
}

/**
 * Tworzy kanał żądań sterujących kierowanych do klienta.
 *
 * Każde żądanie otrzymuje identyfikator i jest rejestrowane jako oczekujące do chwili nadejścia
 * odpowiedzi; przerwanie sygnałem powoduje wycofanie żądania i jego odrzucenie, a zamknięcie wejścia
 * odrzuca wszystkie żądania oczekujące. Odpowiedź o podtypie błędu odrzuca obietnicę, a pozostałe
 * odpowiedzi są przekształcane funkcją `parse`, gdy została podana.
 *
 * @param deps Zależności kanału: funkcja zapisu wierszy oraz opcjonalny generator identyfikatorów.
 * @returns Kanał żądań sterujących.
 */
function createControlRequests(deps: RequestsDeps): ControlRequests {
  const pending = new Map<string, PendingRequest>();
  let inputClosed = false;
  const nextId = deps.nextId ?? (() => newId("req-"));

  const withdraw = (requestId: string): void => {
    deps.write({ type: "control_cancel_request", request_id: requestId });
    const entry = pending.get(requestId);
    if (!entry) return;
    pending.delete(requestId);
    entry.reject(new RequestAbortError());
  };

  const settle = (entry: PendingRequest, response: Record<string, unknown> | undefined): void => {
    if (!entry.parse) return entry.resolve({});
    try {
      entry.resolve(entry.parse(response));
    } catch (failure) {
      entry.reject(failure);
    }
  };

  return {
    send<T>(body: OutboundRequestBody, options: SendOptions<T> = {}): Promise<T> {
      const requestId = options.requestId ?? nextId();
      if (pending.has(requestId)) return Promise.reject(new RequestAbortError(REQUEST_ID_PENDING));
      if (inputClosed) return Promise.reject(new StreamClosedError(STREAM_CLOSED));
      if (options.signal?.aborted) return Promise.reject(new RequestAbortError(REQUEST_ABORTED));
      const request: ControlRequestRow<OutboundRequestBody> = {
        type: "control_request",
        request_id: requestId,
        request: body,
      };
      return new Promise<T>((resolve, reject) => {
        const onAbort = (): void => {
          if (pending.has(requestId)) withdraw(requestId);
        };
        const release = (): void => options.signal?.removeEventListener("abort", onAbort);
        const entry: PendingRequest = {
          request,
          resolve: (value) => {
            release();
            resolve(value as T);
          },
          reject: (reason) => {
            release();
            reject(reason);
          },
          parse: options.parse,
        };
        pending.set(requestId, entry);
        options.signal?.addEventListener("abort", onAbort, { once: true });
        deps.write(request);
      });
    },
    receive(row) {
      const answer = row.response;
      const entry = pending.get(answer.request_id);
      if (!entry) return false;
      pending.delete(answer.request_id);
      if (answer.subtype === "error") entry.reject(new Error(answer.error));
      else settle(entry, answer.response);
      return true;
    },
    closeInput() {
      inputClosed = true;
      for (const entry of pending.values()) {
        entry.reject(new StreamClosedError(STREAM_CLOSED_BEFORE_RESPONSE));
      }
      pending.clear();
    },
    has: (requestId) => pending.has(requestId),
    get size() {
      return pending.size;
    },
  };
}

export {
  RequestAbortError,
  StreamClosedError,
  STREAM_CLOSED_BEFORE_RESPONSE,
  STREAM_CLOSED,
  REQUEST_ABORTED,
  REQUEST_ID_PENDING,
  createControlRequests,
};
export type { SendOptions, ControlRequests, RequestsDeps };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
