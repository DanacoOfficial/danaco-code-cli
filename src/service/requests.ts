// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Żądania sterujące Code CLI do klienta: wysłanie żądania z identyfikatorem, oczekiwanie na jedną
// odpowiedź, dopasowanie jej do żądania, wycofanie żądania po przerwaniu oczekiwania i odrzucenie
// wszystkich oczekujących po zamknięciu wejścia.

import { newId } from "../shared/index.ts";
import type {
  ControlCancelRow,
  ControlRequestRow,
  ControlResponseRow,
  OutboundRequestBody,
} from "./protocol.ts";

class RequestAbortError extends Error {
  constructor(message = "") {
    super(message);
    this.name = "AbortError";
  }
}

class StreamClosedError extends RequestAbortError {}

const STREAM_CLOSED_BEFORE_RESPONSE = "Tool permission stream closed before response received";

const STREAM_CLOSED = "Stream closed";

const REQUEST_ABORTED = "Request aborted";

const REQUEST_ID_PENDING = "a control request with this request_id is already pending";

interface SendOptions<T> {
  signal?: AbortSignal;
  requestId?: string;
  parse?: (response: unknown) => T;
}

interface PendingRequest {
  request: ControlRequestRow<OutboundRequestBody>;
  resolve(value: unknown): void;
  reject(reason: unknown): void;
  parse: ((response: unknown) => unknown) | undefined;
}

interface ControlRequests {
  send<T = Record<string, never>>(body: OutboundRequestBody, options?: SendOptions<T>): Promise<T>;
  receive(response: ControlResponseRow): boolean;
  closeInput(): void;
  has(requestId: string): boolean;
  readonly size: number;
}

interface RequestsDeps {
  write(row: ControlRequestRow<OutboundRequestBody> | ControlCancelRow): void;
  nextId?: () => string;
}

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
