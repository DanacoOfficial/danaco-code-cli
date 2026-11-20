// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: gateway/local/oauth-login (sektor bramy Danaco Code).
// Odpowiedzialność: moduł realizuje logowanie kolejnego konta OAuth bez udziału terminala. Klient
//   okienkowy nie może przekazać kodu autoryzacji przez standardowe wejście, dlatego logowanie
//   przebiega dwuetapowo: Code CLI wydaje adres autoryzacji, a klient po powrocie z przeglądarki
//   odsyła kod oraz stan, na podstawie których następuje wymiana kodu na poświadczenie konta.
// Zależności: procedury systemowe, konfiguracja i komponenty sektora uwierzytelniania (rozstrzyganie
//   konfiguracji usługi, klient OAuth, procedury PKCE, magazyn poświadczeń oraz dostawca tokenu) wraz
//   z typami i błędem rejestru kont sektora bramy.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { homedir } from "node:os";
import { dirname } from "node:path";
import type { EnvSource } from "../../config/index.ts";
import { resolveOAuthEndpoints, SANCTIONED_OAUTH_AUTHORIZE_URL, SANCTIONED_OAUTH_CLIENT_ID, SANCTIONED_OAUTH_REDIRECT_URL, SANCTIONED_OAUTH_SCOPES } from "../../auth/endpoints.ts";
import type { OAuthEndpoints } from "../../auth/endpoints.ts";
import { OAuthClient } from "../../auth/oauth.ts";
import type { FetchLike } from "../../auth/oauth.ts";
import { buildAuthorizeUrl, challengeFor, generateState, generateVerifier } from "../../auth/pkce.ts";
import { FileCredentialStore } from "../../auth/store.ts";
import { OAuthTokenProvider } from "../../auth/token-provider.ts";
import type { SectorKeys } from "../../sdk/keys.ts";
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

/**
 * Zestaw parametrów konfiguracji przebiegu logowania OAuth. Pole `keys` dostarcza konfigurację
 * sektora, pole `directory` katalog kont, pole `fetch` opcjonalną funkcję sieciową, pole `now`
 * opcjonalne źródło czasu, a pole `stateTtlMs` czas ważności stanu wyrażony w milisekundach.
 */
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
 * minutach, dzięki czemu przechwycony adres nie pozwala na dokończenie logowania po jego wygaśnięciu.
 */
class OAuthLoginFlow {
  readonly #keys: SectorKeys;
  readonly #directory: string;
  readonly #endpoints: OAuthEndpoints;
  readonly #client: OAuthClient;
  readonly #now: () => number;
  readonly #ttlMs: number;
  readonly #pending = new Map<string, PendingLogin>();

  /**
   * Tworzy przebieg logowania OAuth na podstawie przekazanej konfiguracji i przygotowuje klienta
   * OAuth. Źródło czasu oraz czas ważności stanu mają wartości domyślne.
   *
   * @param options Konfiguracja przebiegu logowania opisana typem `OAuthLoginOptions`.
   * @throws AccountError o kodzie `ACCOUNT_LOGIN_UNAVAILABLE`, gdy konfiguracja nie zawiera
   *   identyfikatora klienta OAuth.
   */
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

  /**
   * Rozpoczyna logowanie konta, generując weryfikator i stan PKCE, zapamiętując oczekujące logowanie
   * oraz budując adres autoryzacji otwierany przez klienta w przeglądarce.
   *
   * @param name Nazwa konta, dla którego rozpoczynane jest logowanie.
   * @param label Opcjonalna etykieta konta.
   * @returns Obietnica opisu rozpoczęcia autoryzacji z adresem, stanem, adresem przekierowania oraz
   *   terminem ważności stanu.
   * @remarks Procedura zapamiętuje oczekujące logowanie w stanie wewnętrznym przebiegu.
   */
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
   * Strona przekierowania ręcznego pokazuje kod w postaci `kod#stan`; taki napis jest
   * przyjmowany także wtedy, gdy klient nie wydzielił stanu do osobnego pola.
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

  /**
   * Zwraca liczbę oczekujących logowań po uprzednim usunięciu logowań, których stan wygasł.
   *
   * @returns Liczba aktualnie oczekujących logowań.
   * @remarks Procedura usuwa ze stanu wewnętrznego logowania, których czas ważności minął.
   */
  pendingCount(): number {
    this.#dropExpired();
    return this.#pending.size;
  }

  #dropExpired(): void {
    const now = this.#now();
    for (const [state, pending] of this.#pending) if (pending.expiresAt <= now) this.#pending.delete(state);
  }
}

/**
 * Tworzy przebieg logowania OAuth na podstawie zmiennych środowiskowych i konfiguracji sektora,
 * uzupełniając konfigurację o wartości usługi, gdy nie zostały określone jawnie. Bez identyfikatora
 * klienta OAuth logowanie nie jest możliwe, dlatego procedura zwraca wówczas wartość `undefined`, a
 * tryb usługi zgłasza ten brak.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @param keys Konfiguracja sektora.
 * @param home Katalog domowy, z którego wyprowadzany jest katalog kont.
 * @returns Przebieg logowania OAuth albo wartość `undefined`, gdy brak identyfikatora klienta OAuth.
 */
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
