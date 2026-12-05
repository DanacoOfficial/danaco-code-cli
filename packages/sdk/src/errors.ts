// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/sdk/src/errors.ts
// Responsibility:   moduł definiuje hierarchię błędów klienta API, obejmującą błąd HTTP z treścią i nagłówkami, podklasy odpowiadające kodom stanu oraz błędy połączenia, limitu czasu, przerwania i błędy ponawialne.
// Dependencies:     typ błędu DanacoError z sektora współdzielonego oraz procedury rozpoznawania i normalizacji błędów z modułu error-normalize.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { DanacoError } from "@danaco-code-cli/shared/index.ts";
import { isAbortLike, normalizeError } from "./error-normalize.ts";

/** To treść błędu dostawcy: komunikat albo zagnieżdżony obiekt `error`. */
interface ApiErrorBody {
  type?: string;
  error?: { type?: string; message?: string };
  message?: unknown;
}

/** To postać serializowana błędu API, bez nagłówków. */
interface ApiErrorJson {
  status: number | null;
  requestId: string | null;
  workspaceId: string | null;
  type: string | null;
  message: string;
  retryable: boolean;
}

/**
 * Składa komunikat błędu: pole `message` z treści, w razie jego braku serializowana treść, a następnie komunikat
 * zapasowy. Status i treść dają `<status> <treść>`, sam status `<status> status code (no body)`.
 */
function makeMessage(status: number | null | undefined, body: unknown, fallback: string | undefined): string {
  const record = body as ApiErrorBody | null | undefined;
  const fromBody = record && typeof record === "object" && record.message ? (typeof record.message === "string" ? record.message : JSON.stringify(record.message)) : body ? JSON.stringify(body) : fallback;
  if (status && fromBody) return `${status} ${fromBody}`;
  if (status) return `${status} status code (no body)`;
  if (fromBody) return fromBody;
  return "(no status code or body)";
}

/** Zwraca typ błędu z pola `error.type` treści. */
function bodyType(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const type = (body as ApiErrorBody).error?.type;
  return typeof type === "string" ? type : null;
}

/** To błąd API: status, treść, nagłówki (pole nieenumerowalne, pomijane w serializacji), identyfikatory i ponawialność. */
class ApiError extends DanacoError {
  readonly status: number | null;
  readonly requestId: string | null;
  readonly workspaceId: string | null;
  readonly type: string | null;
  readonly error: unknown;
  readonly headers: Headers | undefined;
  readonly retryable: boolean;
  constructor(status: number | null, body: unknown, headers: Headers | undefined, retryable: boolean, fallback?: string, cause?: unknown, code?: string) {
    super(code ?? `API_${status ?? "CONNECTION"}`, makeMessage(status, body, fallback), cause === undefined ? undefined : { cause });
    this.name = "ApiError";
    this.status = status;
    this.requestId = headers?.get("request-id") ?? null;
    this.workspaceId = headers?.get("anthropic-workspace-id") ?? null;
    this.type = bodyType(body);
    this.error = body;
    this.retryable = retryable;
    Object.defineProperty(this, "headers", { value: headers, enumerable: false, writable: false });
  }
  toJSON(): ApiErrorJson {
    return { status: this.status, requestId: this.requestId, workspaceId: this.workspaceId, type: this.type, message: this.message, retryable: this.retryable };
  }
}

/** Błąd odpowiedzi o statusie 400: żądanie jest niepoprawne. */
class BadRequestError extends ApiError {}
/** Błąd odpowiedzi o statusie 401: uwierzytelnienie nie powiodło się. */
class AuthenticationError extends ApiError {}
/** To błąd odpowiedzi o statusie 403: brak uprawnień do wykonania operacji. */
class PermissionDeniedError extends ApiError {}
/** Błąd odpowiedzi o statusie 404: zasób nie został znaleziony. */
class NotFoundError extends ApiError {}
/** Błąd odpowiedzi o statusie 409: żądanie koliduje ze stanem zasobu. */
class ConflictError extends ApiError {}
/**
 * Błąd odpowiedzi o statusie 422: żądanie jest poprawne składniowo, lecz niemożliwe do
 * przetworzenia.
 */
class UnprocessableEntityError extends ApiError {}
/** Błąd odpowiedzi o statusie 429: przekroczono limit żądań. */
class RateLimitError extends ApiError {}
/** To błąd odpowiedzi o statusie 5xx: awaria po stronie serwera. */
class InternalServerError extends ApiError {}

/** To błąd połączenia: bez statusu i nagłówków; przyczyna tylko gdy prawdziwa. */
class ConnectionError extends ApiError {
  constructor(message?: string, cause?: unknown) {
    super(null, undefined, undefined, true, message || "Connection error.", cause ? cause : undefined);
    this.name = "ConnectionError";
  }
}

/** To błąd limitu czasu połączenia. */
class TimeoutError extends ConnectionError {
  constructor(message?: string) {
    super(message ?? "Request timed out.");
    this.name = "TimeoutError";
  }
}

/** To błąd przerwania żądania przez użytkownika; nieponawialny. */
class AbortError extends ApiError {
  constructor(message?: string) {
    super(null, undefined, undefined, false, message || "Request was aborted.");
    this.name = "AbortError";
  }
}

/** To błąd ponawialny poza hierarchią API. */
class RetryableError extends DanacoError {
  constructor(message?: string, cause?: unknown) {
    super("RETRYABLE", message ?? "Retryable error.", cause === undefined ? undefined : { cause });
    this.name = "RetryableError";
  }
}

/** Zwraca prawdę dla kodów ponawianych przez transport: 408, 409, 429 i 5xx. */
function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 409 || status === 429 || status >= 500;
}

/**
 * Tworzy błąd z odpowiedzi: brak statusu albo nagłówków daje błąd połączenia ze znormalizowaną
 * przyczyną; kody 400, 401, 403, 404, 409, 422, 429 i 5xx mają własne klasy, pozostałe klasę bazową.
 */
function generateError(status: number | null | undefined, body: unknown, headers: Headers | undefined, fallback?: string): ApiError {
  if (!status || !headers) return new ConnectionError(fallback, normalizeError(body));
  const retryable = isRetryableStatus(status);
  if (status === 400) return new BadRequestError(status, body, headers, retryable, fallback);
  if (status === 401) return new AuthenticationError(status, body, headers, retryable, fallback);
  if (status === 403) return new PermissionDeniedError(status, body, headers, retryable, fallback);
  if (status === 404) return new NotFoundError(status, body, headers, retryable, fallback);
  if (status === 409) return new ConflictError(status, body, headers, retryable, fallback);
  if (status === 422) return new UnprocessableEntityError(status, body, headers, retryable, fallback);
  if (status === 429) return new RateLimitError(status, body, headers, retryable, fallback);
  if (status >= 500) return new InternalServerError(status, body, headers, retryable, fallback);
  return new ApiError(status, body, headers, retryable, fallback);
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
  RetryableError,
  generateError,
  makeMessage,
  bodyType,
  isRetryableStatus,
  isAbortLike,
};

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
