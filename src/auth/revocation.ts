// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Rozpoznawanie unieważnionego tokenu i klasyfikacja odmów punktu końcowego tokenów. Napisy
// odpowiedzi dostawcy są porównywane dosłownie, więc nie wolno ich zmieniać.

const REVOKED_403 = "OAuth token has been revoked";

const REVOKED_401 = "OAuth access token has been revoked";

const NOT_ALLOWED = "OAuth authentication is currently not allowed for this organization";

const ACCOUNT_ON_HOLD = "account_on_hold";

const REFRESH_TOKEN_EXPIRED = "Refresh token expired";

function isRevokedResponse(status: number | null | undefined, message: string): boolean {
  return (status === 403 && message.includes(REVOKED_403)) || (status === 401 && message.includes(REVOKED_401));
}

function isOAuthNotAllowed(status: number | null | undefined, message: string): boolean {
  return (status === 401 || status === 403) && message.includes(NOT_ALLOWED);
}

interface OAuthErrorBody {
  code: string | undefined;
  description: string | undefined;
}

function readOAuthError(body: unknown): OAuthErrorBody {
  let parsed: unknown = body;
  if (typeof body === "string" && body.includes(ACCOUNT_ON_HOLD)) {
    try {
      parsed = JSON.parse(body);
    } catch {
      // Treść nie jest JSON-em: zostaje tekst, a kod błędu pozostaje nieustalony.
    }
  }
  if (!parsed || typeof parsed !== "object") return { code: undefined, description: undefined };
  const record = parsed as { error?: unknown; error_description?: unknown };
  const code = typeof record.error === "string" ? record.error : typeof (record.error as { type?: unknown })?.type === "string" ? ((record.error as { type: string }).type) : undefined;
  return { code, description: typeof record.error_description === "string" ? record.error_description : undefined };
}

type RefreshFailure = "invalid_grant" | "account_on_hold" | "invalid_scope" | "other";

/** Konto wstrzymane ma pierwszeństwo przed invalid_grant (400 i 401) oraz invalid_scope (400). */
function classifyRefreshFailure(status: number, body: unknown): RefreshFailure {
  const { code, description } = readOAuthError(body);
  if ((status === 400 || status === 401 || status === 403) && (code === "invalid_grant" || code === "access_denied") && description === ACCOUNT_ON_HOLD) return "account_on_hold";
  if ((status === 400 || status === 401) && code === "invalid_grant") return "invalid_grant";
  if (status === 400 && code === "invalid_scope") return "invalid_scope";
  return "other";
}

function isRefreshTokenExpired(body: unknown): boolean {
  return readOAuthError(body).description === REFRESH_TOKEN_EXPIRED;
}

export type { OAuthErrorBody, RefreshFailure };
export { REVOKED_403, REVOKED_401, NOT_ALLOWED, ACCOUNT_ON_HOLD, REFRESH_TOKEN_EXPIRED, isRevokedResponse, isOAuthNotAllowed, readOAuthError, classifyRefreshFailure, isRefreshTokenExpired };
