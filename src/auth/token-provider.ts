// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł dostawcy tokenu. Odpowiada za kontrakt dostawcy, token stały oraz dostawcę OAuth odświeżający
// token przed wygaśnięciem w jednym locie, z unieważnieniem wymuszającym odświeżenie po 401.

import { DanacoError, systemClock } from "../shared/index.ts";
import type { Clock } from "../shared/index.ts";
import { isExpiring } from "./credentials.ts";
import type { OAuthCredentials } from "./credentials.ts";
import type { CredentialStore } from "./store.ts";
import type { OAuthClient } from "./oauth.ts";

// --- Kontrakt dostawcy i token stały ---
interface TokenProvider {
  readonly source: string;
  getToken(): Promise<string>;
  invalidate(): void;
  expiresAt(): number | null;
}

class StaticTokenProvider implements TokenProvider {
  readonly source: string;
  readonly #token: string;
  constructor(token: string, source: string) {
    this.#token = token;
    this.source = source;
  }
  async getToken(): Promise<string> {
    return this.#token;
  }
  invalidate(): void {}
  expiresAt(): number | null {
    return null;
  }
}

// --- Dostawca OAuth z odświeżaniem ---
interface OAuthTokenProviderOptions {
  store: CredentialStore;
  oauth: OAuthClient;
  marginMs: number;
  clock?: Clock;
}

class OAuthTokenProvider implements TokenProvider {
  readonly source = "credentials-store";
  readonly #store: CredentialStore;
  readonly #oauth: OAuthClient;
  readonly #marginMs: number;
  readonly #clock: Clock;
  #forceRefresh = false;
  #inflight: Promise<OAuthCredentials> | null = null;
  constructor(options: OAuthTokenProviderOptions) {
    this.#store = options.store;
    this.#oauth = options.oauth;
    this.#marginMs = options.marginMs;
    this.#clock = options.clock ?? systemClock;
  }
  async getToken(): Promise<string> {
    const stored = await this.#store.read();
    const current = stored?.danacoOauth;
    if (!current) throw new DanacoError("AUTH_NO_CREDENTIALS", `no credentials in ${this.#store.path}`);
    if (!this.#forceRefresh && !isExpiring(current, this.#clock.now(), this.#marginMs)) return current.accessToken;
    return (await this.#refresh(current)).accessToken;
  }
  invalidate(): void {
    this.#forceRefresh = true;
  }
  expiresAt(): number | null {
    return null;
  }
  #refresh(current: OAuthCredentials): Promise<OAuthCredentials> {
    if (this.#inflight) return this.#inflight;
    if (!current.refreshToken) return Promise.reject(new DanacoError("AUTH_NO_REFRESH_TOKEN", "credentials expired and no refresh token"));
    this.#inflight = this.#oauth
      .refresh(current.refreshToken)
      .then(async (next) => {
        await this.#store.write({ danacoOauth: next });
        this.#forceRefresh = false;
        return next;
      })
      .finally(() => {
        this.#inflight = null;
      });
    return this.#inflight;
  }
}

export type { TokenProvider, OAuthTokenProviderOptions };
export { StaticTokenProvider, OAuthTokenProvider };
