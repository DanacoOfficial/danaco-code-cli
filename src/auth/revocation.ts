// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł rozpoznawania unieważnienia. Odpowiada za dosłowne napisy odpowiedzi dostawcy
// oznaczające unieważniony token albo zakaz OAuth w organizacji oraz klasyfikację odpowiedzi
// punktu końcowego tokenów (invalid_grant, konto wstrzymane, invalid_scope).

// --- Napisy odpowiedzi ---
/** Napis unieważnienia przy statusie 403. */
const REVOKED_403 = "OAuth token has been revoked";

/** Napis unieważnienia przy statusie 401. */
const REVOKED_401 = "OAuth access token has been revoked";

/** Napis zakazu OAuth w organizacji (401 albo 403). */
const NOT_ALLOWED = "OAuth authentication is currently not allowed for this organization";

/** Opis błędu oznaczający konto wstrzymane. */
const ACCOUNT_ON_HOLD = "account_on_hold";

/** Opis błędu oznaczający wygaśnięcie tokenu odświeżenia. */
const REFRESH_TOKEN_EXPIRED = "Refresh token expired";

// --- Rozpoznanie unieważnienia ---
/** Zwraca prawdę dla odpowiedzi o unieważnionym tokenie: 403 z jednym napisem albo 401 z drugim. */
function isRevokedResponse(status: number | null | undefined, message: string): boolean {
  return (status === 403 && message.includes(REVOKED_403)) || (status === 401 && message.includes(REVOKED_401));
}

/** Zwraca prawdę, gdy organizacja zabrania OAuth (401 albo 403 z dosłownym napisem). */
function isOAuthNotAllowed(status: number | null | undefined, message: string): boolean {
  return (status === 401 || status === 403) && message.includes(NOT_ALLOWED);
}

// --- Klasyfikacja odpowiedzi punktu końcowego tokenów ---
/** Kod i opis błędu odczytane z treści odpowiedzi OAuth. */
interface OAuthErrorBody {
  code: string | undefined;
  description: string | undefined;
}

/** Odczytuje kod (`error` jako napis albo `error.type`) i `error_description` z treści. */
function readOAuthError(body: unknown): OAuthErrorBody {
  let parsed: unknown = body;
  if (typeof body === "string" && body.includes(ACCOUNT_ON_HOLD)) {
    try {
      parsed = JSON.parse(body);
    } catch {}
  }
  if (!parsed || typeof parsed !== "object") return { code: undefined, description: undefined };
  const record = parsed as { error?: unknown; error_description?: unknown };
  const code = typeof record.error === "string" ? record.error : typeof (record.error as { type?: unknown })?.type === "string" ? ((record.error as { type: string }).type) : undefined;
  return { code, description: typeof record.error_description === "string" ? record.error_description : undefined };
}

/** Rodzaj niepowodzenia odświeżenia rozpoznany po statusie i treści. */
type RefreshFailure = "invalid_grant" | "account_on_hold" | "invalid_scope" | "other";

/**
 * Klasyfikuje odpowiedź tokenów: konto wstrzymane (400/401/403, kod invalid_grant albo
 * access_denied z opisem account_on_hold) ma pierwszeństwo; invalid_grant dla 400/401;
 * invalid_scope dla 400; pozostałe jako inne.
 */
function classifyRefreshFailure(status: number, body: unknown): RefreshFailure {
  const { code, description } = readOAuthError(body);
  if ((status === 400 || status === 401 || status === 403) && (code === "invalid_grant" || code === "access_denied") && description === ACCOUNT_ON_HOLD) return "account_on_hold";
  if ((status === 400 || status === 401) && code === "invalid_grant") return "invalid_grant";
  if (status === 400 && code === "invalid_scope") return "invalid_scope";
  return "other";
}

/** Zwraca prawdę, gdy opis błędu oznacza wygaśnięcie tokenu odświeżenia. */
function isRefreshTokenExpired(body: unknown): boolean {
  return readOAuthError(body).description === REFRESH_TOKEN_EXPIRED;
}

export type { OAuthErrorBody, RefreshFailure };
export { REVOKED_403, REVOKED_401, NOT_ALLOWED, ACCOUNT_ON_HOLD, REFRESH_TOKEN_EXPIRED, isRevokedResponse, isOAuthNotAllowed, readOAuthError, classifyRefreshFailure, isRefreshTokenExpired };
