// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: revocation (sektor auth Danaco Code).
// Odpowiedzialność: moduł rozpoznaje tokeny unieważnione przez dostawcę oraz klasyfikuje odmowy
//   zwracane przez usługę wymiany tokenów. Napisy porównywane z treścią odpowiedzi dostawcy są
//   dopasowywane dosłownie i stanowią część kontraktu protokołu, dlatego ich brzmienie jest stałe.
// Zależności: brak zależności zewnętrznych; moduł operuje na danych przekazanych przez wywołującego.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

/** Komunikat odpowiedzi 403 oznaczający unieważniony token OAuth. */
const REVOKED_403 = "OAuth token has been revoked";

/** Komunikat odpowiedzi 401 oznaczający unieważniony token dostępu OAuth. */
const REVOKED_401 = "OAuth access token has been revoked";

/** Komunikat oznaczający, że uwierzytelnienie OAuth jest niedozwolone dla danej organizacji. */
const NOT_ALLOWED = "OAuth authentication is currently not allowed for this organization";

/** Kod błędu oznaczający konto wstrzymane. */
const ACCOUNT_ON_HOLD = "account_on_hold";

/** Opis błędu zwracany przez dostawcę i oznaczający wygaśnięcie tokenu odświeżenia. */
const REFRESH_TOKEN_EXPIRED = "Refresh token expired";

/**
 * Ocenia, czy odpowiedź dostawcy świadczy o unieważnieniu tokenu.
 *
 * @param status Kod stanu odpowiedzi HTTP albo wartość pusta.
 * @param message Treść komunikatu odpowiedzi.
 * @returns Prawda, gdy status 403 lub 401 zawiera odpowiadający komunikat o unieważnieniu.
 */
function isRevokedResponse(status: number | null | undefined, message: string): boolean {
  return (status === 403 && message.includes(REVOKED_403)) || (status === 401 && message.includes(REVOKED_401));
}

/**
 * Ocenia, czy odpowiedź dostawcy oznacza brak zgody na uwierzytelnienie OAuth dla organizacji.
 *
 * @param status Kod stanu odpowiedzi HTTP albo wartość pusta.
 * @param message Treść komunikatu odpowiedzi.
 * @returns Prawda, gdy status 401 lub 403 zawiera komunikat o niedozwolonym uwierzytelnieniu.
 */
function isOAuthNotAllowed(status: number | null | undefined, message: string): boolean {
  return (status === 401 || status === 403) && message.includes(NOT_ALLOWED);
}

/**
 * Znormalizowana reprezentacja treści błędu OAuth; pole `code` zawiera kod błędu, a pole
 * `description` jego opis, o ile wystąpiły w odpowiedzi.
 */
interface OAuthErrorBody {
  code: string | undefined;
  description: string | undefined;
}

/**
 * Odczytuje kod oraz opis błędu z treści odpowiedzi dostawcy.
 *
 * @param body Treść odpowiedzi w postaci napisu albo obiektu.
 * @returns Znormalizowana treść błędu z opcjonalnym kodem i opisem.
 */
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

/**
 * Kategoria niepowodzenia odświeżenia tokenu: nieprawidłowe nadanie, konto wstrzymane,
 * nieprawidłowy zakres albo inna przyczyna.
 */
type RefreshFailure = "invalid_grant" | "account_on_hold" | "invalid_scope" | "other";

/**
 * Klasyfikuje niepowodzenie odświeżenia tokenu na podstawie kodu stanu i treści odpowiedzi.
 *
 * Konto wstrzymane ma pierwszeństwo przed nieprawidłowym nadaniem (dla statusów 400 i 401) oraz
 * przed nieprawidłowym zakresem (dla statusu 400).
 *
 * @param status Kod stanu odpowiedzi HTTP.
 * @param body Treść odpowiedzi dostawcy.
 * @returns Kategoria niepowodzenia odświeżenia.
 */
function classifyRefreshFailure(status: number, body: unknown): RefreshFailure {
  const { code, description } = readOAuthError(body);
  if ((status === 400 || status === 401 || status === 403) && (code === "invalid_grant" || code === "access_denied") && description === ACCOUNT_ON_HOLD) return "account_on_hold";
  if ((status === 400 || status === 401) && code === "invalid_grant") return "invalid_grant";
  if (status === 400 && code === "invalid_scope") return "invalid_scope";
  return "other";
}

/**
 * Ocenia, czy treść błędu oznacza wygaśnięcie tokenu odświeżenia.
 *
 * @param body Treść odpowiedzi dostawcy.
 * @returns Prawda, gdy opis błędu odpowiada komunikatowi o wygaśnięciu tokenu odświeżenia.
 */
function isRefreshTokenExpired(body: unknown): boolean {
  return readOAuthError(body).description === REFRESH_TOKEN_EXPIRED;
}

export type { OAuthErrorBody, RefreshFailure };
export { REVOKED_403, REVOKED_401, NOT_ALLOWED, ACCOUNT_ON_HOLD, REFRESH_TOKEN_EXPIRED, isRevokedResponse, isOAuthNotAllowed, readOAuthError, classifyRefreshFailure, isRefreshTokenExpired };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
