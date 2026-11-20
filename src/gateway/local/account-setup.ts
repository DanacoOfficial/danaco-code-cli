// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: gateway/local/account-setup (sektor bramy Danaco Code).
// Odpowiedzialność: moduł konfiguruje i wczytuje rejestr kont dla Code CLI, rozstrzygając katalog
//   oraz ścieżki stanu i poświadczeń kont, budując fabrykę poświadczeń dla kont OAuth oraz dołączając
//   logowanie pochodzące ze środowiska jako konto tymczasowe domyślne do chwili jawnej zmiany konta.
// Zależności: procedury systemowe i konfiguracji, komponenty sektora uwierzytelniania (magazyn
//   poświadczeń, klient i dostawca OAuth, rozstrzyganie konfiguracji usługi) oraz typy i komponenty
//   rejestru kont sektora bramy.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { defineGroup, readGroup } from "../../config/index.ts";
import type { EnvSource } from "../../config/index.ts";
import type { ResolvedAuth } from "../../auth/sources.ts";
import { FileCredentialStore } from "../../auth/store.ts";
import { OAuthClient } from "../../auth/oauth.ts";
import { OAuthTokenProvider } from "../../auth/token-provider.ts";
import { resolveOAuthEndpoints, SANCTIONED_OAUTH_AUTHORIZE_URL, SANCTIONED_OAUTH_CLIENT_ID, SANCTIONED_OAUTH_REDIRECT_URL, SANCTIONED_OAUTH_SCOPES } from "../../auth/endpoints.ts";
import type { SectorKeys } from "../../sdk/keys.ts";
import { AccountRegistry, FileStateStore } from "./accounts.ts";
import type { AccountCredential, AccountDescriptor, CredentialFactory } from "./accounts.ts";
import type { AccountPool } from "./pool.ts";

/** Grupa zmiennych konfiguracyjnych uwierzytelniania, z której odczytywany jest katalog kont. */
const ACCOUNTS = defineGroup("AUTH", {
  ACCOUNTS_DIR: { kind: "optional" },
});

/** Nazwa konta tymczasowego tworzonego z logowania pochodzącego ze środowiska. */
const ENVIRONMENT_ACCOUNT = "environment";

/** Nazwa konta: litery, cyfry, kropka, podkreślenie i łącznik, do 64 znaków. */
const ACCOUNT_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** Zwraca katalog kont: zmienna `DANACO_AUTH_ACCOUNTS_DIR`, domyślnie katalog `accounts` w katalogu `.danaco` katalogu domowego. */
function accountsDirectory(env: EnvSource, home: string = homedir()): string {
  return readGroup(ACCOUNTS, env).ACCOUNTS_DIR ?? join(home, ".danaco", "accounts");
}

/**
 * Zwraca ścieżkę pliku stanu rejestru kont w podanym katalogu kont.
 *
 * @param directory Katalog kont.
 * @returns Ścieżka pliku stanu rejestru kont.
 */
function accountsStatePath(directory: string): string {
  return join(directory, "accounts.json");
}

/**
 * Zwraca ścieżkę pliku poświadczeń wskazanego konta w podanym katalogu kont.
 *
 * @param directory Katalog kont.
 * @param name Nazwa konta.
 * @returns Ścieżka pliku poświadczeń konta.
 */
function accountCredentialsPath(directory: string, name: string): string {
  return join(directory, name, "credentials.json");
}

/**
 * Rozstrzyga, czy nazwa konta jest poprawna, to znaczy spełnia wzorzec dopuszczalnych znaków oraz
 * nie jest odwołaniem do katalogu bieżącego ani nadrzędnego.
 *
 * @param name Nazwa konta poddawana walidacji.
 * @returns Wartość logiczna informująca, czy nazwa konta jest poprawna.
 */
function validAccountName(name: string): boolean {
  return ACCOUNT_NAME_PATTERN.test(name) && name !== "." && name !== "..";
}

/**
 * Zwraca fabrykę poświadczeń: konto OAuth dostaje własnego dostawcę z odświeżaniem na własnym
 * magazynie; bez identyfikatora klienta OAuth albo dla innych rodzajów konta zwraca `undefined`.
 */
function oauthCredentialFactory(keys: SectorKeys, directory: string): CredentialFactory {
  return (descriptor: AccountDescriptor): AccountCredential | undefined => {
    const clientId = keys.oauthClientId || SANCTIONED_OAUTH_CLIENT_ID;
    if (descriptor.kind !== "oauth" || !clientId || !validAccountName(descriptor.name)) return undefined;
    const augmented: SectorKeys = {
      ...keys,
      oauthClientId: clientId,
      oauthScopes: keys.oauthScopes.length > 0 ? keys.oauthScopes : [...SANCTIONED_OAUTH_SCOPES],
      oauthAuthorizeUrl: keys.oauthAuthorizeUrl || SANCTIONED_OAUTH_AUTHORIZE_URL,
      oauthRedirectUrl: keys.oauthRedirectUrl || SANCTIONED_OAUTH_REDIRECT_URL,
    };
    const endpoints = resolveOAuthEndpoints(augmented);
    const path = descriptor.credentialsPath ?? accountCredentialsPath(directory, descriptor.name);
    const provider = new OAuthTokenProvider({
      store: new FileCredentialStore(path),
      lockDirectory: dirname(path),
      oauth: new OAuthClient({
        tokenUrl: endpoints.tokenUrl,
        revokeUrl: endpoints.revokeUrl,
        clientId,
        scopes: endpoints.scopes,
        timeoutMs: keys.oauthTimeoutSeconds * 1000,
        revokeTimeoutMs: keys.oauthRevokeTimeoutSeconds * 1000,
      }),
      marginMs: keys.refreshMarginSeconds * 1000,
    });
    return { kind: "token", provider };
  };
}

/**
 * Przekształca rozstrzygnięte poświadczenie uwierzytelnienia na poświadczenie konta odpowiedniego
 * rodzaju: klucz interfejsu API, program dostarczający klucz interfejsu API albo dostawcę tokenu.
 *
 * @param auth Rozstrzygnięte poświadczenie uwierzytelnienia.
 * @returns Poświadczenie konta odpowiadające rodzajowi uwierzytelnienia.
 */
function credentialFromAuth(auth: ResolvedAuth): AccountCredential {
  if (auth.kind === "apiKey") return { kind: "apiKey", apiKey: auth.apiKey };
  if (auth.kind === "apiKeyHelper") return { kind: "apiKeyHelper", helper: auth.helper };
  return { kind: "token", provider: auth.provider };
}

/**
 * Zestaw parametrów konfiguracji rejestru kont. Pole `env` dostarcza źródło zmiennych środowiskowych,
 * pole `keys` konfigurację sektora, pole `auth` opcjonalne rozstrzygnięte poświadczenie ze środowiska,
 * pole `home` katalog domowy, pole `pool` opcjonalną pulę kont, a pole `createCredential` opcjonalną
 * fabrykę poświadczeń zastępującą fabrykę domyślną.
 */
interface AccountSetupOptions {
  env: EnvSource;
  keys: SectorKeys;
  auth: ResolvedAuth | null;
  home?: string;
  pool?: AccountPool;
  createCredential?: CredentialFactory;
}

/**
 * Tworzy i wczytuje rejestr kont. Pojedyncza ścieżka logowania ze środowiska (klucz, token,
 * deskryptor, magazyn OAuth, sesja bramy) staje się kontem tymczasowym `environment`, które jest
 * domyślne, dopóki grupa nie przełączy się jawnie na inne konto.
 */
async function createAccountRegistry(options: AccountSetupOptions): Promise<AccountRegistry> {
  const directory = accountsDirectory(options.env, options.home);
  const registry = new AccountRegistry({
    store: new FileStateStore(accountsStatePath(directory)),
    createCredential: options.createCredential ?? oauthCredentialFactory(options.keys, directory),
    ...(options.pool && { pool: options.pool }),
  });
  await registry.load();
  if (options.auth) {
    const kind = options.auth.kind === "token" ? "token" : "apiKey";
    registry.attachTransient({ name: ENVIRONMENT_ACCOUNT, kind, label: "environment" }, credentialFromAuth(options.auth));
  }
  return registry;
}

export {
  ACCOUNTS,
  ENVIRONMENT_ACCOUNT,
  accountCredentialsPath,
  accountsDirectory,
  accountsStatePath,
  createAccountRegistry,
  credentialFromAuth,
  oauthCredentialFactory,
  validAccountName,
};
export type { AccountSetupOptions };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
