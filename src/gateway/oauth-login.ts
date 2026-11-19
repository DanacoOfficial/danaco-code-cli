// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Logowanie kolejnego konta OAuth bez terminala. Klient okienkowy nie może przekazać kodu przez
// standardowe wejście, dlatego logowanie przebiega w dwóch żądaniach: Code CLI wydaje adres
// autoryzacji, a klient po powrocie z przeglądarki odsyła kod i stan.

import { homedir } from "node:os";
import { dirname } from "node:path";
import type { EnvSource } from "../config/index.ts";
import { resolveOAuthEndpoints, SANCTIONED_OAUTH_AUTHORIZE_URL, SANCTIONED_OAUTH_CLIENT_ID, SANCTIONED_OAUTH_REDIRECT_URL, SANCTIONED_OAUTH_SCOPES } from "../auth/endpoints.ts";
import type { OAuthEndpoints } from "../auth/endpoints.ts";
import { OAuthClient } from "../auth/oauth.ts";
import type { FetchLike } from "../auth/oauth.ts";
import { buildAuthorizeUrl, challengeFor, generateState, generateVerifier } from "../auth/pkce.ts";
import { FileCredentialStore } from "../auth/store.ts";
import { OAuthTokenProvider } from "../auth/token-provider.ts";
import type { SectorKeys } from "../sdk/keys.ts";
import { AccountError } from "./accounts.ts";
import type { AccountCredential } from "./accounts.ts";
import { accountCredentialsPath, accountsDirectory } from "./account-setup.ts";

/**
 * Adres, który klient otwiera w przeglądarce; `expires_at` to termin ważności stanu w ISO 8601.
 */
interface AuthorizationStart {
  url: string;
  state: string;
  redirect_uri: string;
  expires_at: string;
}

/** Konto gotowe do dodania do rejestru po udanej wymianie kodu. */
interface CompletedLogin {
  name: string;
  label?: string;
  credential: AccountCredential;
  credentialsPath: string;
}

interface PendingLogin {
  name: string;
  label?: string;
  verifier: string;
  expiresAt: number;
}

interface OAuthLoginOptions {
  keys: SectorKeys;
  directory: string;
  fetch?: FetchLike;
  now?: () => number;
  stateTtlMs?: number;
}

/**
 * Weryfikator PKCE nigdy nie opuszcza procesu Code CLI: klient zna tylko stan, a weryfikator jest
 * dobierany po stanie dopiero przy wymianie kodu. Stan jest jednorazowy i wygasa po dziesięciu
 * minutach, więc przechwycony adres nie pozwala dokończyć logowania później.
 */
class OAuthLoginFlow {
  readonly #keys: SectorKeys;
  readonly #directory: string;
  readonly #endpoints: OAuthEndpoints;
  readonly #client: OAuthClient;
  readonly #now: () => number;
  readonly #ttlMs: number;
  readonly #pending = new Map<string, PendingLogin>();

  constructor(options: OAuthLoginOptions) {
    if (!options.keys.oauthClientId)
      throw new AccountError("ACCOUNT_LOGIN_UNAVAILABLE", "OAuth login requires DANACO_OAUTH_CLIENT_ID");
    this.#keys = options.keys;
    this.#directory = options.directory;
    this.#endpoints = resolveOAuthEndpoints(options.keys);
    this.#now = options.now ?? Date.now;
    this.#ttlMs = options.stateTtlMs ?? 10 * 60 * 1000;
    this.#client = new OAuthClient({
      tokenUrl: this.#endpoints.tokenUrl,
      revokeUrl: this.#endpoints.revokeUrl,
      clientId: options.keys.oauthClientId,
      scopes: this.#endpoints.scopes,
      timeoutMs: options.keys.oauthTimeoutSeconds * 1000,
      revokeTimeoutMs: options.keys.oauthRevokeTimeoutSeconds * 1000,
      ...(options.fetch && { fetch: options.fetch }),
    });
  }

  async begin(name: string, label?: string): Promise<AuthorizationStart> {
    this.#dropExpired();
    const verifier = generateVerifier();
    const state = generateState();
    const expiresAt = this.#now() + this.#ttlMs;
    this.#pending.set(state, { name, verifier, expiresAt, ...(label !== undefined && { label }) });
    const url = buildAuthorizeUrl({
      authorizeUrl: this.#endpoints.authorizeUrl,
      clientId: this.#keys.oauthClientId ?? "",
      scopes: this.#endpoints.scopes,
      codeChallenge: await challengeFor(verifier),
      state,
      redirect: { kind: "manual", url: this.#endpoints.redirectUrl },
    });
    return { url, state, redirect_uri: this.#endpoints.redirectUrl, expires_at: new Date(expiresAt).toISOString() };
  }

  /**
   * Strona przekierowania ręcznego pokazuje kod w postaci `kod#stan`, jak w oryginale; taki
   * napis jest przyjmowany także wtedy, gdy klient nie wydzielił stanu do osobnego pola.
   */
  async complete(rawCode: string, rawState: string | undefined): Promise<CompletedLogin> {
    const [code = "", embedded] = rawCode.trim().split("#", 2);
    const state = rawState ?? embedded ?? "";
    this.#dropExpired();
    const pending = this.#pending.get(state);
    if (!pending) throw new AccountError("ACCOUNT_LOGIN_STATE_INVALID", "the login state is unknown or has expired");
    this.#pending.delete(state);
    const credentials = await this.#client.exchangeCode({
      code,
      codeVerifier: pending.verifier,
      redirectUri: this.#endpoints.redirectUrl,
      state,
    });
    const credentialsPath = accountCredentialsPath(this.#directory, pending.name);
    const store = new FileCredentialStore(credentialsPath);
    await store.write({ danacoOauth: { ...credentials, clientId: this.#keys.oauthClientId ?? "" } });
    const provider = new OAuthTokenProvider({
      store,
      oauth: this.#client,
      marginMs: this.#keys.refreshMarginSeconds * 1000,
      lockDirectory: dirname(credentialsPath),
    });
    return {
      name: pending.name,
      credential: { kind: "token", provider },
      credentialsPath,
      ...(pending.label !== undefined && { label: pending.label }),
    };
  }

  pendingCount(): number {
    this.#dropExpired();
    return this.#pending.size;
  }

  #dropExpired(): void {
    const now = this.#now();
    for (const [state, pending] of this.#pending) if (pending.expiresAt <= now) this.#pending.delete(state);
  }
}

/** Bez identyfikatora klienta OAuth logowanie nie jest możliwe i tryb usługi zgłasza ten brak. */
function createOAuthLoginFlow(env: EnvSource, keys: SectorKeys, home: string = homedir()): OAuthLoginFlow | undefined {
  const clientId = keys.oauthClientId || SANCTIONED_OAUTH_CLIENT_ID;
  if (!clientId) return undefined;
  const scopes = keys.oauthScopes.length > 0 ? keys.oauthScopes : [...SANCTIONED_OAUTH_SCOPES];
  const augmented: SectorKeys = {
    ...keys,
    oauthClientId: clientId,
    oauthScopes: scopes,
    oauthAuthorizeUrl: keys.oauthAuthorizeUrl || SANCTIONED_OAUTH_AUTHORIZE_URL,
    oauthRedirectUrl: keys.oauthRedirectUrl || SANCTIONED_OAUTH_REDIRECT_URL,
  };
  return new OAuthLoginFlow({ keys: augmented, directory: accountsDirectory(env, home) });
}

export { OAuthLoginFlow, createOAuthLoginFlow };
export type { AuthorizationStart, CompletedLogin, OAuthLoginOptions };
