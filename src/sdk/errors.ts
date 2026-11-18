// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł błędów API. Odpowiada za hierarchię błędów klienta: błąd API z kodem HTTP, treścią i
// nagłówkami, podklasy per kod, błędy połączenia, limitu czasu, przerwania i ponawialne,
// składanie komunikatu z kodu i treści jak w pierwowzorze oraz serializację bez nagłówków.

import { DanacoError } from "../shared/index.ts";
import { isAbortLike, normalizeError } from "./error-normalize.ts";

// --- Kształt treści błędu i postać serializowana ---
/** Treść błędu dostawcy: komunikat na szczycie albo zagnieżdżony obiekt `error` z typem. */
interface ApiErrorBody {
  type?: string;
  error?: { type?: string; message?: string };
  message?: unknown;
}

/** Postać serializowana błędu API: pola proste, bez obiektu nagłówków. */
interface ApiErrorJson {
  status: number | null;
  requestId: string | null;
  workspaceId: string | null;
  type: string | null;
  message: string;
  retryable: boolean;
}

// --- Składanie komunikatu ---
/**
 * Składa komunikat jak pierwowzór: gdy treść ma prawdziwe `message`, bierze je (nie-napis przez
 * JSON); gdy treść jest prawdziwa bez `message`, serializuje całą treść; inaczej używa
 * komunikatu zapasowego. Status i treść dają `<status> <treść>`, sam status `<status> status
 * code (no body)`, sama treść ją samą, brak obu komunikat stały.
 */
function makeMessage(status: number | null | undefined, body: unknown, fallback: string | undefined): string {
  const record = body as ApiErrorBody | null | undefined;
  const fromBody = record && typeof record === "object" && record.message ? (typeof record.message === "string" ? record.message : JSON.stringify(record.message)) : body ? JSON.stringify(body) : fallback;
  if (status && fromBody) return `${status} ${fromBody}`;
  if (status) return `${status} status code (no body)`;
  if (fromBody) return fromBody;
  return "(no status code or body)";
}

/** Wyprowadza typ błędu z zagnieżdżonego pola `error.type` treści. */
function bodyType(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const type = (body as ApiErrorBody).error?.type;
  return typeof type === "string" ? type : null;
}

// --- Błąd bazowy API i podklasy per kod HTTP ---
/**
 * Błąd API: status, treść, nagłówki (pole nieenumerowalne), identyfikator żądania i obszaru
 * roboczego z nagłówków, typ z treści oraz znacznik ponawialności. Konstruktor przyjmuje też
 * komunikat zapasowy używany, gdy treść jest pusta.
 */
class ApiError extends DanacoError {
  readonly status: number | null;
  readonly requestId: string | null;
  readonly workspaceId: string | null;
  readonly type: string | null;
  readonly error: unknown;
  readonly headers: Headers | undefined;
  readonly retryable: boolean;
  constructor(status: number | null, body: unknown, headers: Headers | undefined, retryable: boolean, fallback?: string, cause?: unknown) {
    super(`API_${status ?? "CONNECTION"}`, makeMessage(status, body, fallback), cause === undefined ? undefined : { cause });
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

/** Błąd 400. */
class BadRequestError extends ApiError {}
/** Błąd 401. */
class AuthenticationError extends ApiError {}
/** Błąd 403. */
class PermissionDeniedError extends ApiError {}
/** Błąd 404. */
class NotFoundError extends ApiError {}
/** Błąd 409. */
class ConflictError extends ApiError {}
/** Błąd 422. */
class UnprocessableEntityError extends ApiError {}
/** Błąd 429. */
class RateLimitError extends ApiError {}
/** Błąd 5xx. */
class InternalServerError extends ApiError {}

// --- Błędy połączenia, limitu czasu, przerwania i ponawialne ---
/** Błąd połączenia: bez statusu i nagłówków; komunikat domyślny, przyczyna tylko gdy prawdziwa. */
class ConnectionError extends ApiError {
  constructor(message?: string, cause?: unknown) {
    super(null, undefined, undefined, true, message || "Connection error.", cause ? cause : undefined);
    this.name = "ConnectionError";
  }
}

/** Błąd limitu czasu połączenia; pusty komunikat przechodzi w komunikat błędu połączenia. */
class TimeoutError extends ConnectionError {
  constructor(message?: string) {
    super(message ?? "Request timed out.");
    this.name = "TimeoutError";
  }
}

/** Błąd przerwania żądania przez użytkownika; nieponawialny; pusty komunikat daje domyślny. */
class AbortError extends ApiError {
  constructor(message?: string) {
    super(null, undefined, undefined, false, message || "Request was aborted.");
    this.name = "AbortError";
  }
}

/** Błąd ponawialny poza hierarchią API; przyczyna przypisana, gdy różna od undefined. */
class RetryableError extends DanacoError {
  constructor(message?: string, cause?: unknown) {
    super("RETRYABLE", message ?? "Retryable error.", cause === undefined ? undefined : { cause });
    this.name = "RetryableError";
  }
}

// --- Wybór klasy błędu po odpowiedzi ---
/** Zwraca prawdę dla kodów ponawianych przez transport: 408, 409, 429 i 5xx. */
function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 409 || status === 429 || status >= 500;
}

/**
 * Tworzy błąd z odpowiedzi: brak statusu albo nagłówków daje błąd połączenia z komunikatem
 * zapasowym i znormalizowaną przyczyną; 400/401/403/404/409/422/429 i 5xx mają własne klasy,
 * pozostałe kody klasę bazową.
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
