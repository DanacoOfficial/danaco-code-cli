// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: oauth (sektor auth Danaco Code).
// Odpowiedzialność: moduł udostępnia klienta OAuth realizującego wymianę kodu autoryzacji w
//   przepływie PKCE, odświeżenie tokenu oraz jego unieważnienie. Komunikaty błędów i treści żądań
//   stanowią część kontraktu protokołu z usługą OAuth i zachowują stałe brzmienie.
// Zależności: typ błędu domeny i zegar systemowy ze sektora współdzielonego, definicje poświadczeń
//   z modułu credentials oraz klasyfikacja niepowodzeń odświeżenia z modułu revocation.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { DanacoError, systemClock } from "../shared/index.ts";
import type { Clock } from "../shared/index.ts";
import type { OAuthCredentials } from "./credentials.ts";
import { classifyRefreshFailure } from "./revocation.ts";
import type { RefreshFailure } from "./revocation.ts";

/** Sygnatura funkcji wykonującej żądanie sieciowe zgodna z interfejsem pobierania zasobów. */
type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/** Odbiorca komunikatów diagnostycznych klienta OAuth z poziomami ostrzeżenia oraz śledzenia. */
interface OAuthLogger {
  warn(message: string): void;
  debug(message: string): void;
}

/**
 * Opcje konfiguracji klienta OAuth: adresy wymiany tokenów i unieważnienia, identyfikator klienta,
 * zakresy, limity czasu żądań oraz opcjonalne zależności pobierania, zegara i rejestratora.
 */
interface OAuthOptions {
  tokenUrl: string;
  revokeUrl: string;
  clientId: string;
  scopes: string[];
  timeoutMs: number;
  revokeTimeoutMs: number;
  fetch?: FetchLike;
  clock?: Clock;
  logger?: OAuthLogger;
}

/**
 * Dane wejściowe wymiany kodu autoryzacji: kod autoryzacji, weryfikator kodu PKCE, adres
 * przekierowania, wartość stanu oraz opcjonalny czas ważności tokenu.
 */
interface ExchangeInput {
  code: string;
  codeVerifier: string;
  redirectUri: string;
  state: string;
  expiresIn?: number;
}

/**
 * Dane wejściowe odświeżenia tokenu: opcjonalne zakresy, opcjonalny czas ważności oraz opcjonalny
 * sygnał przerwania żądania.
 */
interface RefreshInput {
  scopes?: string[];
  expiresIn?: number;
  signal?: AbortSignal;
}

/**
 * Struktura odpowiedzi usługi tokenów: token dostępu, opcjonalny token odświeżenia, czas ważności
 * tokenu dostępu oraz opcjonalny czas ważności tokenu odświeżenia i zakresy.
 */
interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  refresh_token_expires_in?: number;
  scope?: string;
}

/**
 * Błąd odpowiedzi usługi OAuth. Oprócz kodu i komunikatu domeny przenosi kod stanu HTTP, surową
 * treść odpowiedzi oraz sklasyfikowaną kategorię niepowodzenia.
 */
class OAuthResponseError extends DanacoError {
  readonly status: number;
  readonly body: unknown;
  readonly failure: RefreshFailure;
  constructor(status: number, body: unknown, failure: RefreshFailure, message: string) {
    super(`OAUTH_${failure.toUpperCase()}`, message);
    this.name = "OAuthResponseError";
    this.status = status;
    this.body = body;
    this.failure = failure;
  }
}

/** Identyfikator żądania w odpowiedzi potwierdza, że odpowiedź pochodzi od serwera OAuth. */
const REQUEST_ID_STAMP = /^req_[A-Za-z0-9_-]{1,36}$/;

/**
 * Predykat typu sprawdzający, czy wartość jest poprawną odpowiedzią usługi tokenów.
 *
 * @param value Wartość do sprawdzenia.
 * @returns Prawda, gdy wartość zawiera tekstowy token dostępu oraz liczbowy czas ważności.
 */
function isTokenResponse(value: unknown): value is TokenResponse {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<TokenResponse>;
  return typeof record.access_token === "string" && typeof record.expires_in === "number";
}

/**
 * Rozkłada napis zakresów rozdzielonych spacjami na listę pojedynczych zakresów.
 *
 * @param scope Napis zakresów albo wartość innego typu.
 * @returns Lista niepustych zakresów; pusta lista, gdy wejście nie jest napisem.
 */
function parseScopes(scope: unknown): string[] {
  return typeof scope === "string" ? scope.split(" ").filter(Boolean) : [];
}

/**
 * Żądania mają limit czasu i nie podążają za przekierowaniami, a błąd sieciowy jest zgłaszany jako
 * OAUTH_UNREACHABLE. Unieważnienie nigdy nie zgłasza wyjątku.
 */
class OAuthClient {
  readonly #options: OAuthOptions;
  readonly #fetch: FetchLike;
  readonly #clock: Clock;
  readonly #logger: OAuthLogger | undefined;
  constructor(options: OAuthOptions) {
    this.#options = options;
    this.#fetch = options.fetch ?? ((input, init) => fetch(input, init));
    this.#clock = options.clock ?? systemClock;
    this.#logger = options.logger;
  }

  /**
   * Wymienia kod autoryzacji na poświadczenia OAuth.
   *
   * Status 401 oznacza nieprawidłowy kod autoryzacji; inny status odmowny skutkuje komunikatem
   * zawierającym kod stanu oraz treść odpowiedzi.
   *
   * @param input Dane wejściowe wymiany kodu autoryzacji.
   * @returns Poświadczenia OAuth zbudowane z odpowiedzi usługi tokenów.
   * @throws OAuthResponseError, gdy usługa zwróci status inny niż 200.
   * @throws DanacoError o kodzie OAUTH_UNREACHABLE, gdy usługa jest nieosiągalna, albo
   *   OAUTH_MALFORMED, gdy odpowiedź ma niepoprawną strukturę.
   */
  async exchangeCode(input: ExchangeInput): Promise<OAuthCredentials> {
    const body: Record<string, string | number> = {
      grant_type: "authorization_code",
      code: input.code,
      redirect_uri: input.redirectUri,
      client_id: this.#options.clientId,
      code_verifier: input.codeVerifier,
      state: input.state,
    };
    if (input.expiresIn !== undefined) body.expires_in = input.expiresIn;
    const response = await this.#post(this.#options.tokenUrl, JSON.stringify(body), "application/json", this.#options.timeoutMs);
    if (response.status !== 200) {
      const text = await response.text().catch(() => "");
      const message = response.status === 401 ? "Authentication failed: Invalid authorization code" : `Token exchange failed (${response.status}): ${response.statusText}`;
      throw new OAuthResponseError(response.status, text, classifyRefreshFailure(response.status, text), message);
    }
    return this.#credentialsFrom(await response.json(), null);
  }

  /**
   * Odświeża token dostępu na podstawie tokenu odświeżenia.
   *
   * Status odmowny skutkuje błędem sklasyfikowanym jako nieprawidłowe nadanie, konto wstrzymane
   * albo nieprawidłowy zakres.
   *
   * @param refreshToken Token odświeżenia przesyłany do usługi.
   * @param input Dane wejściowe odświeżenia: zakresy, czas ważności oraz sygnał przerwania.
   * @returns Odświeżone poświadczenia OAuth.
   * @throws OAuthResponseError, gdy usługa zwróci status inny niż 200.
   * @throws DanacoError o kodzie OAUTH_UNREACHABLE lub OAUTH_MALFORMED w razie niedostępności albo
   *   niepoprawnej struktury odpowiedzi.
   */
  async refresh(refreshToken: string, input: RefreshInput = {}): Promise<OAuthCredentials> {
    const scopes = input.scopes && input.scopes.length > 0 ? input.scopes : this.#options.scopes;
    const body: Record<string, string | number> = { grant_type: "refresh_token", refresh_token: refreshToken, client_id: this.#options.clientId, scope: scopes.join(" ") };
    if (input.expiresIn !== undefined) body.expires_in = input.expiresIn;
    const response = await this.#post(this.#options.tokenUrl, JSON.stringify(body), "application/json", this.#options.timeoutMs, input.signal);
    if (response.status !== 200) {
      let parsed: unknown = await response.text().catch(() => "");
      try {
        parsed = JSON.parse(parsed as string);
      } catch {
        // Treść błędu nie jest JSON-em: do klasyfikacji trafia tekst.
      }
      throw new OAuthResponseError(response.status, parsed, classifyRefreshFailure(response.status, parsed), `Token refresh failed: ${response.statusText}`);
    }
    return this.#credentialsFrom(await response.json(), refreshToken);
  }

  /**
   * Unieważnia token w usłudze OAuth.
   *
   * Zwraca prawdę tylko dla odpowiedzi z zakresu 2xx opatrzonej potwierdzonym identyfikatorem
   * żądania. Pozostałe wyniki skutkują wartością fałsz oraz wpisem diagnostycznym; wylogowanie
   * lokalne jest wykonywane niezależnie od wyniku. Metoda nie zgłasza wyjątków.
   *
   * @param token Token do unieważnienia.
   * @param tokenTypeHint Podpowiedź rodzaju tokenu przekazywana usłudze.
   * @returns Prawda, gdy usługa potwierdziła unieważnienie; w przeciwnym razie fałsz.
   */
  async revoke(token: string, tokenTypeHint: "refresh_token" | "access_token" = "refresh_token"): Promise<boolean> {
    try {
      const body = JSON.stringify({ token, token_type_hint: tokenTypeHint, client_id: this.#options.clientId });
      const response = await this.#post(this.#options.revokeUrl, body, "application/json", this.#options.revokeTimeoutMs);
      if (response.status < 200 || response.status >= 300) {
        this.#logger?.warn(`OAuth token revoke failed (status=${response.status}); continuing with local logout.`);
        return false;
      }
      if (!REQUEST_ID_STAMP.test(response.headers.get("request-id") ?? "")) {
        this.#logger?.debug("OAuth token revoke answered 2xx without a stamped request id; not counted as acknowledged.");
        return false;
      }
      return true;
    } catch {
      this.#logger?.warn("OAuth token revoke failed (status=network); continuing with local logout.");
      return false;
    }
  }

  async #post(url: string, body: string, contentType: string, timeoutMs: number, signal?: AbortSignal): Promise<Response> {
    const signals = [AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])];
    try {
      return await this.#fetch(url, { method: "POST", headers: { "content-type": contentType }, body, signal: AbortSignal.any(signals), redirect: "manual" });
    } catch (cause) {
      throw new DanacoError("OAUTH_UNREACHABLE", "token endpoint unreachable", { cause });
    }
  }

  /** Brak refresh_token w odpowiedzi zachowuje poprzedni token odświeżenia. */
  #credentialsFrom(data: unknown, previousRefresh: string | null): OAuthCredentials {
    if (!isTokenResponse(data)) throw new DanacoError("OAUTH_MALFORMED", "token endpoint returned malformed body");
    const now = this.#clock.now();
    const credentials: OAuthCredentials = {
      accessToken: data.access_token,
      refreshToken: data.refresh_token ?? previousRefresh,
      expiresAt: now + data.expires_in * 1000,
      scopes: data.scope ? parseScopes(data.scope) : [...this.#options.scopes],
      clientId: this.#options.clientId,
    };
    if (typeof data.refresh_token_expires_in === "number") credentials.refreshTokenExpiresAt = now + data.refresh_token_expires_in * 1000;
    return credentials;
  }
}

export type { FetchLike, OAuthLogger, OAuthOptions, ExchangeInput, RefreshInput, TokenResponse };
export { OAuthClient, OAuthResponseError, isTokenResponse, parseScopes, REQUEST_ID_STAMP };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
