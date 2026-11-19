// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Rejestr kont dla Code CLI; logowanie ze środowiska jest dołączane jako konto tymczasowe.

import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { defineGroup, readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";
import type { ResolvedAuth } from "../auth/sources.ts";
import { FileCredentialStore } from "../auth/store.ts";
import { OAuthClient } from "../auth/oauth.ts";
import { OAuthTokenProvider } from "../auth/token-provider.ts";
import { resolveOAuthEndpoints, SANCTIONED_OAUTH_AUTHORIZE_URL, SANCTIONED_OAUTH_CLIENT_ID, SANCTIONED_OAUTH_REDIRECT_URL, SANCTIONED_OAUTH_SCOPES } from "../auth/endpoints.ts";
import type { SectorKeys } from "../sdk/keys.ts";
import { AccountRegistry, FileStateStore } from "./accounts.ts";
import type { AccountCredential, AccountDescriptor, CredentialFactory } from "./accounts.ts";
import type { AccountPool } from "./pool.ts";

const ACCOUNTS = defineGroup("AUTH", {
  ACCOUNTS_DIR: { kind: "optional" },
});

const ENVIRONMENT_ACCOUNT = "environment";

/** Nazwa konta: litery, cyfry, kropka, podkreślenie i łącznik, do 64 znaków. */
const ACCOUNT_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** Zwraca katalog kont: zmienna `DANACO_AUTH_ACCOUNTS_DIR`, domyślnie katalog `accounts` w katalogu `.danaco` katalogu domowego. */
function accountsDirectory(env: EnvSource, home: string = homedir()): string {
  return readGroup(ACCOUNTS, env).ACCOUNTS_DIR ?? join(home, ".danaco", "accounts");
}

function accountsStatePath(directory: string): string {
  return join(directory, "accounts.json");
}

function accountCredentialsPath(directory: string, name: string): string {
  return join(directory, name, "credentials.json");
}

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

function credentialFromAuth(auth: ResolvedAuth): AccountCredential {
  if (auth.kind === "apiKey") return { kind: "apiKey", apiKey: auth.apiKey };
  if (auth.kind === "apiKeyHelper") return { kind: "apiKeyHelper", helper: auth.helper };
  return { kind: "token", provider: auth.provider };
}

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
