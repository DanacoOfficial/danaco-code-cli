// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Poświadczenie sesji bramy: czas wygaśnięcia jest odczytywany z pola exp tokenu JWT (bez
// weryfikacji podpisu), a odnowienie przebiega tokenem odświeżenia na punkcie końcowym bramy.

import { DanacoError, systemClock } from "../shared/index.ts";
import type { Clock } from "../shared/index.ts";
import { StaticTokenProvider } from "./token-provider.ts";
import type { TokenProvider } from "./token-provider.ts";
import type { FetchLike } from "./oauth.ts";

/** Brak wymaganego przedrostka oznacza brak wymogu. */
function isSessionCredential(credential: string, prefix: string | undefined): boolean {
  if (credential.length === 0) return false;
  return prefix === undefined || prefix === "" || credential.startsWith(prefix);
}

/** Podpis nie jest weryfikowany, bo token służy tylko do odczytu czasu wygaśnięcia. */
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

/** Pole exp jest w sekundach; brak pola oznacza token bez wygaśnięcia. */
function jwtExpiresAt(token: string): number {
  const exp = decodeJwtPayload(token)?.exp;
  return typeof exp === "number" ? exp * 1000 : Number.MAX_SAFE_INTEGER;
}

interface GatewaySession {
  url: string;
  credential: string;
  expiresAt: number;
  refreshToken: string | undefined;
  tokenEndpoint: string | undefined;
}

interface GatewaySessionOptions {
  timeoutMs: number;
  marginMs: number;
  clock?: Clock;
  fetch?: FetchLike;
  logger?: { warn(message: string): void; debug(message: string): void };
}

interface GatewayTokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token?: string | null;
}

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

/** Bez tokenu odświeżenia powstaje dostawca stały, a z tokenem dostawca odnawialny. */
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
