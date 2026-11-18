// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł żądań sterujących silnika do klienta. Odpowiada za wysyłanie żądania z identyfikatorem,
// oczekiwanie na jedną odpowiedź, dopasowanie odpowiedzi do żądania, wycofanie żądania po
// przerwaniu oczekiwania oraz odrzucenie wszystkich oczekujących żądań po zamknięciu wejścia.

import { newId } from "../shared/index.ts";
import type {
  ControlCancelRow,
  ControlRequestRow,
  ControlResponseRow,
  OutboundRequestBody,
} from "./protocol.ts";

// --- Błędy żądań ---
/** Błąd przerwania oczekiwania na odpowiedź: wycofanie żądania albo zamknięcie wejścia. */
class RequestAbortError extends Error {
  constructor(message = "") {
    super(message);
    this.name = "AbortError";
  }
}

/** Błąd zamknięcia strumienia wejścia z żądaniem uprawnienia, na które nie przyszła odpowiedź. */
class StreamClosedError extends RequestAbortError {}

/** Komunikat odrzucenia żądań oczekujących w chwili zamknięcia wejścia. */
const STREAM_CLOSED_BEFORE_RESPONSE = "Tool permission stream closed before response received";

/** Komunikat odmowy wysłania żądania po zamknięciu wejścia. */
const STREAM_CLOSED = "Stream closed";

/** Komunikat odmowy wysłania żądania z przerwanym sygnałem. */
const REQUEST_ABORTED = "Request aborted";

/** Komunikat odmowy wysłania żądania z identyfikatorem, który już oczekuje na odpowiedź. */
const REQUEST_ID_PENDING = "a control request with this request_id is already pending";

// --- Menedżer żądań ---
/** Opcje wysłania żądania: sygnał przerwania, własny identyfikator i walidacja odpowiedzi. */
interface SendOptions<T> {
  signal?: AbortSignal;
  requestId?: string;
  parse?: (response: unknown) => T;
}

/** Żądanie oczekujące na odpowiedź klienta. */
interface PendingRequest {
  request: ControlRequestRow<OutboundRequestBody>;
  resolve(value: unknown): void;
  reject(reason: unknown): void;
  parse: ((response: unknown) => unknown) | undefined;
}

/** Menedżer żądań sterujących: wysyłka, dopasowanie odpowiedzi i sprzątanie po zamknięciu. */
interface ControlRequests {
  send<T = Record<string, never>>(body: OutboundRequestBody, options?: SendOptions<T>): Promise<T>;
  receive(response: ControlResponseRow): boolean;
  closeInput(): void;
  has(requestId: string): boolean;
  readonly size: number;
}

/** Zależności menedżera: zapis wiersza do klienta i źródło identyfikatorów żądań. */
interface RequestsDeps {
  write(row: ControlRequestRow<OutboundRequestBody> | ControlCancelRow): void;
  nextId?: () => string;
}

/**
 * Tworzy menedżera żądań. Odpowiedź pozytywna rozwiązuje żądanie wynikiem (po walidacji, gdy ją
 * podano, a bez niej pustym obiektem); odpowiedź odmowna je odrzuca; wycofanie przez sygnał
 * zapisuje `control_cancel_request` i odrzuca żądanie; zamknięcie wejścia odrzuca oczekujące.
 */
function createControlRequests(deps: RequestsDeps): ControlRequests {
  const pending = new Map<string, PendingRequest>();
  let inputClosed = false;
  const nextId = deps.nextId ?? (() => newId("req-"));

  /** Wycofuje żądanie przerwane sygnałem: informuje klienta i odrzuca oczekiwanie. */
  const withdraw = (requestId: string): void => {
    deps.write({ type: "control_cancel_request", request_id: requestId });
    const entry = pending.get(requestId);
    if (!entry) return;
    pending.delete(requestId);
    entry.reject(new RequestAbortError());
  };

  /** Rozwiązuje oczekujące żądanie wartością z odpowiedzi, stosując walidację, jeśli jest. */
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
        const entry: PendingRequest = {
          request,
          resolve: (value) => resolve(value as T),
          reject,
          parse: options.parse,
        };
        pending.set(requestId, entry);
        options.signal?.addEventListener("abort", () => withdraw(requestId), { once: true });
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
