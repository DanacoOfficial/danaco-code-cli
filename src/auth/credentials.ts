// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: credentials (sektor auth Danaco Code).
// Odpowiedzialność: moduł definiuje rekord poświadczeń OAuth oraz reguły ich oceny. Udostępnia
//   funkcje rozpoznawania bliskiego wygaśnięcia tokenu, wykrywania wygasłego logowania, kontroli
//   zakresu wnioskowania, walidacji znaczników czasu oraz scalania poświadczeń przy logowaniu i
//   odświeżeniu, a także predykat sprawdzający poprawność zapisanej struktury poświadczeń.
// Zależności: brak zależności zewnętrznych; moduł operuje wyłącznie na typach i funkcjach
//   zdefiniowanych lokalnie.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

/** Źródło informacji o rodzaju subskrypcji: logowanie albo profil użytkownika. */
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

/**
 * Struktura utrwalana w magazynie poświadczeń; pole `danacoOauth` przechowuje rekord OAuth, a pole
 * `danacoAccessKey` klucz dostępu konta Danaco (bez daty ważności i bez odświeżania).
 */
interface StoredCredentials {
  danacoAccessKey?: string;
  danacoOauth?: OAuthCredentials;
}

/**
 * Warunek wygaśnięcia `now + margines >= expiresAt` jest nieostry; `expiresAt` równe 0 zawsze
 * wygasa.
 */
/**
 * Ocenia, czy token dostępu wygasa w granicach zadanego marginesu.
 *
 * @param credentials Poświadczenia z polem `expiresAt`.
 * @param now Bieżący znacznik czasu w milisekundach.
 * @param marginMs Margines wyprzedzenia w milisekundach.
 * @returns Prawda, gdy token ma wyznaczony czas wygaśnięcia i wygasa w granicach marginesu; fałsz,
 *   gdy token nie ma wyznaczonego czasu wygaśnięcia.
 */
function isExpiring(credentials: Pick<OAuthCredentials, "expiresAt">, now: number, marginMs: number): boolean {
  if (credentials.expiresAt === null) return false;
  return now + marginMs >= credentials.expiresAt;
}

/**
 * Ocenia, czy poświadczenia reprezentują wygasłe logowanie.
 *
 * @param credentials Poświadczenia z polem `refreshToken` albo wartość niezdefiniowana.
 * @returns Prawda, gdy token odświeżenia jest pustym napisem oznaczającym martwe logowanie.
 */
function isDeadLogin(credentials: Pick<OAuthCredentials, "refreshToken"> | undefined): boolean {
  return credentials?.refreshToken === "";
}

/**
 * Sprawdza, czy zbiór zakresów obejmuje uprawnienie wnioskowania użytkownika.
 *
 * @param scopes Lista zakresów albo wartość niezdefiniowana.
 * @returns Prawda, gdy lista zawiera zakres uprawnienia wnioskowania użytkownika.
 */
function hasInferenceScope(scopes: readonly string[] | undefined): boolean {
  return Array.isArray(scopes) && scopes.includes("user:inference");
}

/**
 * Znacznik czasu jest uznawany za błędny, gdy wypada przed ustalonym dolnym progiem epoki albo
 * przekracza dziesięć lat liczone od chwili bieżącej.
 */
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

/**
 * Predykat typu sprawdzający, czy wartość jest poprawnym rekordem zapisanych poświadczeń.
 *
 * @param value Wartość do sprawdzenia.
 * @returns Prawda, gdy wartość jest obiektem bez pola `danacoOauth` albo z polem `danacoOauth`
 *   zawierającym pola wymaganych typów.
 */
function isStoredCredentials(value: unknown): value is StoredCredentials {
  if (!value || typeof value !== "object") return false;
  const record = value as { danacoOauth?: unknown; danacoAccessKey?: unknown };
  if (record.danacoAccessKey !== undefined && (typeof record.danacoAccessKey !== "string" || record.danacoAccessKey === "")) return false;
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
