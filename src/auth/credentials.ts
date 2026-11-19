// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Rekord poświadczeń OAuth; reguły wygasania i scalania jak w pierwowzorze.

type SubscriptionSource = "sign_in" | "profile";

/**
 * Pusty token odświeżenia oznacza martwe logowanie, a `expiresAt` równe null token bez
 * wygaśnięcia (ms).
 */
interface OAuthCredentials {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number | null;
  refreshTokenExpiresAt?: number;
  scopes: string[];
  subscriptionType?: string | null;
  subscriptionTypeSource?: SubscriptionSource;
  rateLimitTier?: string | null;
  clientId?: string;
  loginEnded?: "time_limit";
}

interface StoredCredentials {
  danacoOauth?: OAuthCredentials;
}

/**
 * Warunek wygaśnięcia `now + margines >= expiresAt` jest nieostry; `expiresAt` równe 0 zawsze
 * wygasa.
 */
function isExpiring(credentials: Pick<OAuthCredentials, "expiresAt">, now: number, marginMs: number): boolean {
  if (credentials.expiresAt === null) return false;
  return now + marginMs >= credentials.expiresAt;
}

function isDeadLogin(credentials: Pick<OAuthCredentials, "refreshToken"> | undefined): boolean {
  return credentials?.refreshToken === "";
}

function hasInferenceScope(scopes: readonly string[] | undefined): boolean {
  return Array.isArray(scopes) && scopes.includes("user:inference");
}

/** Znacznik czasu poza przedziałem od 2025-01-01 do dziesięciu lat w przód jest uznawany za błędny. */
function isValidTimestamp(value: unknown, now: number): value is number {
  return typeof value === "number" && value >= Date.UTC(2025, 0, 1) && value <= now + 315360000000;
}

/**
 * Przy logowaniu nowa chwila wygaśnięcia odświeżenia jest przyjmowana tylko wtedy, gdy jest
 * poprawna. Przy odświeżeniu zachowywana jest mniejsza z wartości, a bez poprawnej poprzedniej
 * żadna nie jest ustawiana.
 */
function mergeCredentials(existing: OAuthCredentials | undefined, next: OAuthCredentials, mode: "refresh" | "sign_in", now: number): OAuthCredentials {
  const existingValid = existing && isValidTimestamp(existing.refreshTokenExpiresAt, now) ? existing.refreshTokenExpiresAt : undefined;
  const nextValid = isValidTimestamp(next.refreshTokenExpiresAt, now) ? next.refreshTokenExpiresAt : undefined;
  let refreshTokenExpiresAt: number | undefined;
  if (mode === "sign_in") refreshTokenExpiresAt = nextValid;
  else refreshTokenExpiresAt = existingValid === undefined ? undefined : Math.min(existingValid, nextValid ?? existingValid);
  const merged: OAuthCredentials = { ...existing, ...next };
  if (refreshTokenExpiresAt === undefined) delete merged.refreshTokenExpiresAt;
  else merged.refreshTokenExpiresAt = refreshTokenExpiresAt;
  merged.rateLimitTier = next.rateLimitTier ?? (mode === "sign_in" ? null : (existing?.rateLimitTier ?? null));
  return merged;
}

function isStoredCredentials(value: unknown): value is StoredCredentials {
  if (!value || typeof value !== "object") return false;
  const record = value as { danacoOauth?: unknown };
  if (record.danacoOauth === undefined) return true;
  const oauth = record.danacoOauth as Partial<OAuthCredentials> | null;
  return (
    !!oauth &&
    typeof oauth.accessToken === "string" &&
    (oauth.refreshToken === null || typeof oauth.refreshToken === "string") &&
    (oauth.expiresAt === null || typeof oauth.expiresAt === "number") &&
    Array.isArray(oauth.scopes)
  );
}

export type { OAuthCredentials, StoredCredentials, SubscriptionSource };
export { isExpiring, isDeadLogin, hasInferenceScope, isValidTimestamp, mergeCredentials, isStoredCredentials };
