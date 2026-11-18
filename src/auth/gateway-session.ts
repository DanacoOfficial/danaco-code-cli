// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł poświadczenia sesji bramy. Odpowiada za sprawdzenie przedrostka poświadczenia, odczyt
// chwili wygaśnięcia z pola exp tokenu JWT bez weryfikacji podpisu, oraz odnowienie poświadczenia
// tokenem odświeżenia na punkcie końcowym bramy z walidacją odpowiedzi i strażnikami zmiany.

import { DanacoError, systemClock } from "../shared/index.ts";
import type { Clock } from "../shared/index.ts";
import { StaticTokenProvider } from "./token-provider.ts";
import type { TokenProvider } from "./token-provider.ts";
import type { FetchLike } from "./oauth.ts";

// --- Walidacja przedrostka i odczyt JWT ---
/**
 * Zwraca prawdę, gdy poświadczenie jest niepuste i ma wymagany przedrostek (brak przedrostka = brak
 * wymogu).
 */
function isSessionCredential(credential: string, prefix: string | undefined): boolean {
  if (credential.length === 0) return false;
  return prefix === undefined || prefix === "" || credential.startsWith(prefix);
}

/**
 * Dekoduje ładunek JWT (base64url, bez weryfikacji podpisu); błąd albo zła liczba części daje null.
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
 * Chwila wygaśnięcia z pola exp (sekundy) jako milisekundy; brak pola daje największą bezpieczną
 * liczbę.
 */
function jwtExpiresAt(token: string): number {
  const exp = decodeJwtPayload(token)?.exp;
  return typeof exp === "number" ? exp * 1000 : Number.MAX_SAFE_INTEGER;
}

// --- Poświadczenie sesji i odnowienie ---
/** Poświadczenie sesji bramy z tokenem odświeżenia dostawcy tożsamości i punktem końcowym. */
interface GatewaySession {
  url: string;
  credential: string;
  expiresAt: number;
  refreshToken: string | undefined;
  tokenEndpoint: string | undefined;
}

/** Zależności odnowienia: limit czasu, margines, zegar, fetch i dziennik. */
interface GatewaySessionOptions {
  timeoutMs: number;
  marginMs: number;
  clock?: Clock;
  fetch?: FetchLike;
  logger?: { warn(message: string): void; debug(message: string): void };
}

/** Odpowiedź punktu końcowego bramy. */
interface GatewayTokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token?: string | null;
}

/**
 * Sprawdza odpowiedź bramy: access_token napis, expires_in liczba, refresh_token napis albo brak.
 */
function isGatewayTokenResponse(value: unknown): value is GatewayTokenResponse {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<GatewayTokenResponse>;
  return typeof record.access_token === "string" && typeof record.expires_in === "number" && (record.refresh_token == null || typeof record.refresh_token === "string");
}

/**
 * Dostawca poświadczenia sesji bramy. Odnawia tylko, gdy jest token odświeżenia i (wymuszenie
 * albo do wygaśnięcia zostało mniej niż margines — nierówność ostra); żądanie form-urlencoded na
 * punkt końcowy albo `<url>/oauth/token`, bez przekierowań; zła odpowiedź zostawia stan;
 * invalid_grant czyści token odświeżenia; zmiana poświadczenia w trakcie odrzuca wynik.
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
  get session(): GatewaySession {
    return this.#session;
  }
  async getToken(): Promise<string> {
    await this.refresh(false);
    return this.#session.credential;
  }
  invalidate(): void {
    void this.refresh(true);
  }
  expiresAt(): number | null {
    return this.#session.expiresAt;
  }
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
      } catch {}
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
 * Buduje dostawcę z poświadczenia sesji: brak albo zły przedrostek daje null; bez tokenu
 * odświeżenia dostawca stały z wygaśnięciem z JWT albo z czasu życia w godzinach; z tokenem
 * odświeżenia dostawca odnawialny.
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
