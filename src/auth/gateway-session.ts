// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: gateway-session (sektor auth Danaco Code).
// Odpowiedzialność: moduł obsługuje poświadczenie sesji bramy. Czas wygaśnięcia poświadczenia jest
//   odczytywany z pola exp tokenu JWT bez weryfikacji podpisu, ponieważ token służy wyłącznie do
//   ustalenia terminu ważności; odnowienie poświadczenia następuje z użyciem tokenu odświeżenia na
//   wskazanym adresie usługi bramy.
// Zależności: typ błędu domeny i zegar systemowy ze sektora współdzielonego, dostawca tokenu
//   stałego z modułu token-provider oraz sygnatura funkcji pobierania z modułu oauth.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { DanacoError, systemClock } from "../shared/index.ts";
import type { Clock } from "../shared/index.ts";
import { StaticTokenProvider } from "./token-provider.ts";
import type { TokenProvider } from "./token-provider.ts";
import type { FetchLike } from "./oauth.ts";

/**
 * Ocenia, czy poświadczenie spełnia wymóg przedrostka sesji bramy.
 *
 * @param credential Wartość poświadczenia.
 * @param prefix Wymagany przedrostek; brak przedrostka lub pusty napis oznacza brak wymogu.
 * @returns Prawda, gdy poświadczenie jest niepuste i spełnia wymóg przedrostka.
 */
function isSessionCredential(credential: string, prefix: string | undefined): boolean {
  if (credential.length === 0) return false;
  return prefix === undefined || prefix === "" || credential.startsWith(prefix);
}

/**
 * Dekoduje ładunek tokenu JWT bez weryfikacji podpisu, ponieważ token służy wyłącznie do odczytu
 * czasu wygaśnięcia.
 *
 * @param token Token JWT w postaci napisu.
 * @returns Zdekodowany ładunek jako obiekt albo wartość null, gdy token jest nieprawidłowy.
 */
function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const payload = Buffer.from((parts[1] as string).replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
    const parsed: unknown = JSON.parse(payload);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * Odczytuje czas wygaśnięcia z pola exp tokenu JWT.
 *
 * @param token Token JWT w postaci napisu.
 * @returns Czas wygaśnięcia w milisekundach; wartość maksymalną, gdy pole exp nie występuje, co
 *   odpowiada tokenowi bez wyznaczonego wygaśnięcia.
 */
function jwtExpiresAt(token: string): number {
  const exp = decodeJwtPayload(token)?.exp;
  return typeof exp === "number" ? exp * 1000 : Number.MAX_SAFE_INTEGER;
}

/**
 * Stan sesji bramy: adres usługi, wartość poświadczenia, czas wygaśnięcia, opcjonalny token
 * odświeżenia oraz opcjonalny adres usługi wymiany tokenów.
 */
interface GatewaySession {
  url: string;
  credential: string;
  expiresAt: number;
  refreshToken: string | undefined;
  tokenEndpoint: string | undefined;
}

/**
 * Opcje dostawcy sesji bramy: limit czasu żądania, margines wyprzedzenia wygaśnięcia oraz
 * opcjonalne zależności zegara, pobierania i rejestratora.
 */
interface GatewaySessionOptions {
  timeoutMs: number;
  marginMs: number;
  clock?: Clock;
  fetch?: FetchLike;
  logger?: { warn(message: string): void; debug(message: string): void };
}

/**
 * Struktura odpowiedzi usługi wymiany tokenów bramy: token dostępu, czas ważności oraz opcjonalny
 * token odświeżenia.
 */
interface GatewayTokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token?: string | null;
}

/**
 * Predykat typu sprawdzający, czy wartość jest poprawną odpowiedzią usługi wymiany tokenów bramy.
 *
 * @param value Wartość do sprawdzenia.
 * @returns Prawda, gdy wartość zawiera tekstowy token dostępu, liczbowy czas ważności oraz token
 *   odświeżenia o dopuszczalnym typie.
 */
function isGatewayTokenResponse(value: unknown): value is GatewayTokenResponse {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<GatewayTokenResponse>;
  return typeof record.access_token === "string" && typeof record.expires_in === "number" && (record.refresh_token == null || typeof record.refresh_token === "string");
}

/**
 * Odnowienie następuje tylko przy tokenie odświeżenia i gdy do wygaśnięcia zostało mniej niż
 * margines (lub wymuszono). Żądanie nie podąża za przekierowaniami, a zmiana poświadczenia w
 * trakcie odrzuca wynik.
 */
class GatewaySessionProvider implements TokenProvider {
  readonly source = "gateway-session";
  #session: GatewaySession;
  readonly #options: GatewaySessionOptions;
  readonly #clock: Clock;
  readonly #fetch: FetchLike;
  #inflight: Promise<void> | null = null;
  constructor(session: GatewaySession, options: GatewaySessionOptions) {
    this.#session = session;
    this.#options = options;
    this.#clock = options.clock ?? systemClock;
    this.#fetch = options.fetch ?? ((input, init) => fetch(input, init));
  }
  /** Zwraca bieżący stan sesji bramy. */
  get session(): GatewaySession {
    return this.#session;
  }
  /**
   * Zwraca aktualne poświadczenie sesji, odświeżając je w razie potrzeby.
   *
   * @returns Aktualne poświadczenie sesji bramy.
   * @sideeffect Może wykonać żądanie odnowienia poświadczenia.
   */
  async getToken(): Promise<string> {
    await this.refresh(false);
    return this.#session.credential;
  }
  /**
   * Wyzwala odnowienie poświadczenia w tle.
   *
   * @sideeffect Rozpoczyna asynchroniczne odnowienie poświadczenia bez oczekiwania na wynik.
   */
  invalidate(): void {
    void this.refresh(true);
  }
  /**
   * Zwraca znacznik czasu wygaśnięcia bieżącego poświadczenia sesji.
   *
   * @returns Znacznik czasu wygaśnięcia w milisekundach.
   */
  expiresAt(): number | null {
    return this.#session.expiresAt;
  }
  /**
   * Odnawia poświadczenie sesji, gdy dostępny jest token odświeżenia oraz gdy do wygaśnięcia
   * pozostało mniej niż margines albo gdy wymuszono odnowienie.
   *
   * @param force Wymusza odnowienie niezależnie od pozostałego czasu ważności.
   * @returns Obietnica rozwiązywana po zakończeniu bieżącego odnowienia; równoczesne wywołania
   *   współdzielą jedno żądanie.
   * @sideeffect Może wykonać żądanie sieciowe i zaktualizować stan sesji.
   */
  refresh(force: boolean): Promise<void> {
    if (this.#inflight) return this.#inflight;
    const session = this.#session;
    if (!session.refreshToken || (!force && session.expiresAt - this.#clock.now() >= this.#options.marginMs)) return Promise.resolve();
    this.#inflight = this.#refreshOnce(session).finally(() => {
      this.#inflight = null;
    });
    return this.#inflight;
  }
  async #refreshOnce(session: GatewaySession): Promise<void> {
    const endpoint = session.tokenEndpoint ?? `${session.url}/oauth/token`;
    let response: Response;
    try {
      response = await this.#fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: session.refreshToken as string }).toString(),
        signal: AbortSignal.timeout(this.#options.timeoutMs),
        redirect: "manual",
      });
    } catch (error) {
      this.#options.logger?.debug(`[gateway-refresh] transient failure: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    if (response.status < 200 || response.status >= 300) {
      let body: unknown = await response.text().catch(() => "");
      try {
        body = JSON.parse(body as string);
      } catch {
        // Treść błędu nie jest JSON-em: zostaje tekst, a kod błędu pozostaje nieustalony.
      }
      const code = body && typeof body === "object" ? (body as { error?: unknown }).error : undefined;
      if (code === "invalid_grant") {
        if (this.#session !== session) {
          this.#options.logger?.debug("[gateway-refresh] auth changed mid-refresh; discarding invalid_grant");
          return;
        }
        this.#options.logger?.warn("[gateway-refresh] IdP rejected refresh token; clearing it");
        this.#session = { ...session, refreshToken: undefined };
        return;
      }
      this.#options.logger?.debug(`[gateway-refresh] transient failure: status ${response.status}`);
      return;
    }
    const data: unknown = await response.json().catch(() => undefined);
    if (!isGatewayTokenResponse(data)) {
      this.#options.logger?.debug("[gateway-refresh] malformed response; will retry later");
      return;
    }
    if (this.#session !== session) {
      this.#options.logger?.debug("[gateway-refresh] auth changed mid-refresh; discarding");
      return;
    }
    this.#session = { ...session, credential: data.access_token, expiresAt: this.#clock.now() + data.expires_in * 1000, refreshToken: data.refresh_token ?? session.refreshToken };
    this.#options.logger?.debug("[gateway-refresh] refreshed gateway JWT");
  }
}

/**
 * Tworzy dostawcę tokenu dla poświadczenia sesji bramy.
 *
 * Bez tokenu odświeżenia powstaje dostawca stały, a przy dostępnym tokenie odświeżenia i
 * parametrach odnowienia dostawca odnawialny.
 *
 * @param credential Wartość poświadczenia sesji albo wartość niezdefiniowana.
 * @param prefix Wymagany przedrostek poświadczenia.
 * @param options Parametry: adres usługi, czas ważności bufora, opcjonalny token odświeżenia, adres
 *   usługi wymiany tokenów, parametry odnowienia oraz opcjonalne źródło czasu.
 * @returns Dostawca tokenu albo wartość null, gdy poświadczenie jest nieobecne lub nie spełnia
 *   wymogu przedrostka.
 */
function sessionCredentialProvider(
  credential: string | undefined,
  prefix: string | undefined,
  options: { url: string; ttlHours: number; refreshToken?: string; tokenEndpoint?: string; refresh?: GatewaySessionOptions; now?: number },
): TokenProvider | null {
  if (!credential || !isSessionCredential(credential, prefix)) return null;
  const fromJwt = jwtExpiresAt(credential);
  const expiresAt = fromJwt !== Number.MAX_SAFE_INTEGER ? fromJwt : (options.now ?? Date.now()) + options.ttlHours * 3600000;
  if (!options.refreshToken || !options.refresh) return new StaticTokenProvider(credential, "gateway-session", expiresAt);
  return new GatewaySessionProvider(
    { url: options.url, credential, expiresAt, refreshToken: options.refreshToken, tokenEndpoint: options.tokenEndpoint },
    options.refresh,
  );
}

export type { GatewaySession, GatewaySessionOptions, GatewayTokenResponse };
export { isSessionCredential, decodeJwtPayload, jwtExpiresAt, isGatewayTokenResponse, GatewaySessionProvider, sessionCredentialProvider, DanacoError as GatewaySessionError };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
