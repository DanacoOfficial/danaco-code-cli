// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł błędów API. Odpowiada za hierarchię błędów per kod HTTP, składanie komunikatu z kodu i treści,
// identyfikator żądania z nagłówków, serializację bez obiektu nagłówków oraz błędy połączenia, limitu czasu i przerwania.

import { DanacoError } from "../shared/index.ts";

// --- Kształt treści błędu dostawcy i postać serializowana ---
interface ApiErrorBody {
  type?: string;
  error?: { type?: string; message?: string };
  message?: string;
}

interface ApiErrorJson {
  status: number | null;
  requestId: string | null;
  type: string | null;
  message: string;
  retryable: boolean;
}

// --- Odczyt pól z nagłówków i treści błędu ---
function headerValue(headers: Headers | undefined, name: string): string | null {
  return headers?.get(name) ?? null;
}

function bodyMessage(body: unknown): string | null {
  if (!body || typeof body !== "object") return typeof body === "string" ? body : null;
  const record = body as ApiErrorBody;
  if (record.error?.message) return record.error.message;
  if (record.message) return record.message;
  return null;
}

function bodyType(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const record = body as ApiErrorBody;
  return record.error?.type ?? record.type ?? null;
}

// --- Błąd bazowy API i podklasy per kod HTTP ---
class ApiError extends DanacoError {
  readonly status: number | null;
  readonly requestId: string | null;
  readonly type: string | null;
  readonly body: unknown;
  readonly headers: Headers | undefined;
  readonly retryable: boolean;
  constructor(status: number | null, body: unknown, headers: Headers | undefined, retryable: boolean, cause?: unknown) {
    super(`API_${status ?? "CONNECTION"}`, ApiError.describe(status, body), cause === undefined ? undefined : { cause });
    this.name = "ApiError";
    this.status = status;
    this.requestId = headerValue(headers, "request-id") ?? headerValue(headers, "x-request-id");
    this.type = bodyType(body);
    this.body = body;
    this.retryable = retryable;
    Object.defineProperty(this, "headers", { value: headers, enumerable: false, writable: false });
  }
  static describe(status: number | null, body: unknown): string {
    const message = bodyMessage(body);
    if (status !== null && message) return `${status} ${message}`;
    if (status !== null) return `${status} status code (no body)`;
    return message ?? "(no status code or body)";
  }
  toJSON(): ApiErrorJson {
    return { status: this.status, requestId: this.requestId, type: this.type, message: this.message, retryable: this.retryable };
  }
}

class BadRequestError extends ApiError {}
class AuthenticationError extends ApiError {}
class PermissionDeniedError extends ApiError {}
class NotFoundError extends ApiError {}
class ConflictError extends ApiError {}
class UnprocessableEntityError extends ApiError {}
class RateLimitError extends ApiError {}
class InternalServerError extends ApiError {}

// --- Błędy połączenia, limitu czasu i przerwania żądania ---
class ConnectionError extends ApiError {
  constructor(message: string, cause?: unknown) {
    super(null, { message }, undefined, true, cause);
    this.name = "ConnectionError";
  }
}

class TimeoutError extends ConnectionError {
  constructor(message = "Request timed out.") {
    super(message);
    this.name = "TimeoutError";
  }
}

class AbortError extends ApiError {
  constructor(message = "Request was aborted.") {
    super(null, { message }, undefined, false);
    this.name = "AbortError";
  }
}

// --- Wybór klasy błędu po kodzie HTTP i rozpoznanie przerwania ---
function generateError(status: number, body: unknown, headers: Headers | undefined): ApiError {
  if (status === 400) return new BadRequestError(status, body, headers, false);
  if (status === 401) return new AuthenticationError(status, body, headers, false);
  if (status === 403) return new PermissionDeniedError(status, body, headers, false);
  if (status === 404) return new NotFoundError(status, body, headers, false);
  if (status === 408) return new ApiError(status, body, headers, true);
  if (status === 409) return new ConflictError(status, body, headers, true);
  if (status === 422) return new UnprocessableEntityError(status, body, headers, false);
  if (status === 429) return new RateLimitError(status, body, headers, true);
  if (status >= 500) return new InternalServerError(status, body, headers, true);
  return new ApiError(status, body, headers, false);
}

function isAbortLike(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const record = value as { name?: unknown; message?: unknown };
  return record.name === "AbortError" || String(record.message ?? "").includes("FetchRequestCanceledException");
}

export type { ApiErrorBody, ApiErrorJson };
export {
  ApiError,
  BadRequestError,
  AuthenticationError,
  PermissionDeniedError,
  NotFoundError,
  ConflictError,
  UnprocessableEntityError,
  RateLimitError,
  InternalServerError,
  ConnectionError,
  TimeoutError,
  AbortError,
  generateError,
  isAbortLike,
};
