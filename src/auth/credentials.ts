// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł typów poświadczeń. Odpowiada za kształt rekordu OAuth w magazynie, sprawdzenie
// zbliżającego się wygaśnięcia z marginesem, rozpoznanie martwego logowania i scalanie rekordu
// po odświeżeniu według reguł pierwowzoru.

// --- Rekord poświadczeń i zawartość magazynu ---
/** Źródło typu subskrypcji zapisanego w rekordzie. */
type SubscriptionSource = "sign_in" | "profile";

/**
 * Poświadczenia OAuth: token dostępu i odświeżenia (pusty napis oznacza martwe logowanie),
 * chwile wygaśnięcia w milisekundach (`expiresAt` równe null dla tokenu bez wygaśnięcia),
 * zakresy oraz pola konta kopiowane z profilu.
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

/** Zawartość magazynu: rekord OAuth pod kluczem `danacoOauth`. */
interface StoredCredentials {
  danacoOauth?: OAuthCredentials;
}

// --- Wygaśnięcie, martwe logowanie i walidacja ---
/**
 * Zwraca prawdę, gdy token wygasa: `now + margines >= expiresAt` (nierówność nieostra). Brak
 * `expiresAt` oznacza token bez wygaśnięcia; `expiresAt` równe 0 jest zawsze wygasłe.
 */
function isExpiring(credentials: Pick<OAuthCredentials, "expiresAt">, now: number, marginMs: number): boolean {
  if (credentials.expiresAt === null) return false;
  return now + marginMs >= credentials.expiresAt;
}

/** Zwraca prawdę dla martwego logowania: pusty token odświeżenia. */
function isDeadLogin(credentials: Pick<OAuthCredentials, "refreshToken"> | undefined): boolean {
  return credentials?.refreshToken === "";
}

/** Zwraca prawdę, gdy zakresy obejmują wnioskowanie (`user:inference`). */
function hasInferenceScope(scopes: readonly string[] | undefined): boolean {
  return Array.isArray(scopes) && scopes.includes("user:inference");
}

/** Dopuszczalny znacznik czasu: liczba od 2025-01-01 do dziesięciu lat w przód od teraz. */
function isValidTimestamp(value: unknown, now: number): value is number {
  return typeof value === "number" && value >= Date.UTC(2025, 0, 1) && value <= now + 315360000000;
}

/**
 * Scala rekord po odświeżeniu albo logowaniu: przy logowaniu nowa chwila wygaśnięcia tokenu
 * odświeżenia jest brana tylko, gdy poprawna; przy odświeżeniu istniejąca poprawna wartość jest
 * zachowywana jako minimum z nową, a brak poprawnej istniejącej daje brak wartości. Próg limitu
 * nowy albo istniejący, a przy logowaniu domyślnie null.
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

/** Sprawdza strukturę zawartości magazynu: brak rekordu albo rekord o wymaganych polach. */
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
