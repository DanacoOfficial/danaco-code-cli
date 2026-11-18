// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł klienta OAuth. Odpowiada za wymianę kodu autoryzacji (PKCE) i odświeżenie tokenu na punkcie
// końcowym tokenów, limit czasu żądania, walidację odpowiedzi i wyliczenie chwili wygaśnięcia.

import { DanacoError, systemClock } from "../shared/index.ts";
import type { Clock } from "../shared/index.ts";
import type { OAuthCredentials } from "./credentials.ts";

// --- Opcje klienta, wejście wymiany kodu i odpowiedź punktu końcowego tokenów ---
type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

interface OAuthOptions {
  tokenUrl: string;
  clientId: string;
  scopes: string[];
  timeoutMs: number;
  fetch?: FetchLike;
  clock?: Clock;
}

interface ExchangeInput {
  code: string;
  codeVerifier: string;
  redirectUri: string;
  state: string;
}

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope?: string;
}

function isTokenResponse(value: unknown): value is TokenResponse {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<TokenResponse>;
  return typeof record.access_token === "string" && typeof record.expires_in === "number";
}

// --- Klient: wymiana kodu, odświeżenie i wspólne żądanie POST ---
class OAuthClient {
  readonly #options: OAuthOptions;
  readonly #fetch: FetchLike;
  readonly #clock: Clock;
  constructor(options: OAuthOptions) {
    this.#options = options;
    this.#fetch = options.fetch ?? ((input, init) => fetch(input, init));
    this.#clock = options.clock ?? systemClock;
  }
  async exchangeCode(input: ExchangeInput): Promise<OAuthCredentials> {
    return this.#post(
      {
        grant_type: "authorization_code",
        code: input.code,
        redirect_uri: input.redirectUri,
        client_id: this.#options.clientId,
        code_verifier: input.codeVerifier,
        state: input.state,
      },
      "OAUTH_EXCHANGE_FAILED",
      null,
    );
  }
  async refresh(refreshToken: string): Promise<OAuthCredentials> {
    return this.#post(
      { grant_type: "refresh_token", refresh_token: refreshToken, client_id: this.#options.clientId, scope: this.#options.scopes.join(" ") },
      "OAUTH_REFRESH_FAILED",
      refreshToken,
    );
  }
  async #post(body: Record<string, string>, code: string, previousRefresh: string | null): Promise<OAuthCredentials> {
    let response: Response;
    try {
      response = await this.#fetch(this.#options.tokenUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.#options.timeoutMs),
      });
    } catch (cause) {
      throw new DanacoError(code, "token endpoint unreachable", { cause });
    }
    if (response.status !== 200) {
      throw new DanacoError(code, response.status === 401 ? "authentication failed: invalid grant" : `token endpoint returned ${response.status}`);
    }
    const data: unknown = await response.json();
    if (!isTokenResponse(data)) throw new DanacoError(code, "token endpoint returned malformed body");
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token ?? previousRefresh,
      expiresAt: this.#clock.now() + data.expires_in * 1000,
      scopes: data.scope ? data.scope.split(" ").filter(Boolean) : [...this.#options.scopes],
    };
  }
}

export type { FetchLike, OAuthOptions, ExchangeInput, TokenResponse };
export { OAuthClient, isTokenResponse };
