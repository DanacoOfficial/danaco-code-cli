// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Klient OAuth: wymiana kodu autoryzacji (PKCE), odświeżenie i unieważnienie tokenu. Komunikaty
// błędów i treści żądań są zgodne z pierwowzorem, więc nie należy ich przeformułowywać.

import { DanacoError, systemClock } from "../shared/index.ts";
import type { Clock } from "../shared/index.ts";
import type { OAuthCredentials } from "./credentials.ts";
import { classifyRefreshFailure } from "./revocation.ts";
import type { RefreshFailure } from "./revocation.ts";

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

interface OAuthLogger {
  warn(message: string): void;
  debug(message: string): void;
}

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

interface ExchangeInput {
  code: string;
  codeVerifier: string;
  redirectUri: string;
  state: string;
  expiresIn?: number;
}

interface RefreshInput {
  scopes?: string[];
  expiresIn?: number;
  signal?: AbortSignal;
}

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  refresh_token_expires_in?: number;
  scope?: string;
}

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

function isTokenResponse(value: unknown): value is TokenResponse {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<TokenResponse>;
  return typeof record.access_token === "string" && typeof record.expires_in === "number";
}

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
   * Status 401 oznacza nieprawidłowy kod; inny status odmowny daje komunikat ze statusem i
   * treścią.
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
   * Status odmowny daje błąd sklasyfikowany jako invalid_grant, konto wstrzymane lub
   * invalid_scope.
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
   * Zwraca prawdę tylko dla odpowiedzi 2xx z identyfikatorem żądania. Pozostałe wyniki dają fałsz
   * i wpis w dzienniku, a wylogowanie lokalne i tak się wykonuje.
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
