// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Logowanie OAuth do serwerów MCP: kod autoryzacji z PKCE przez port zwrotny, wymiana i
// odświeżanie tokenu przez wstrzyknięty dostęp sieciowy oraz magazyn tokenów w pliku 0600.
// Sekrety są redagowane w podglądzie i dzienniku; żaden token nie trafia do logu w postaci jawnej.

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { homedir } from "node:os";
import { err, ok, writeFileAtomicSync } from "../shared/index.ts";
import type { Clock, Result } from "../shared/index.ts";
import type { EnvSource } from "../config/index.ts";
import type { NetworkPort } from "./transport-types.ts";
import { readProgramsOauth } from "./mcp-keys.ts";

type OAuthErrorCode = "network" | "unauthorized" | "protocol" | "config" | "state_mismatch" | "store";

interface OAuthError {
  code: OAuthErrorCode;
  message: string;
}

interface OAuthToken {
  accessToken: string;
  tokenType?: string;
  refreshToken?: string;
  expiresAt?: number;
  scope?: string;
}

interface OAuthServer {
  authorizationEndpoint: string;
  tokenEndpoint: string;
  clientId: string;
  scopes?: string[];
  clientSecret?: string;
  clientMetadataUrl?: string;
  resource?: string;
}

interface TokenStore {
  get(key: string): OAuthToken | undefined;
  set(key: string, token: OAuthToken): Result<void, string>;
  remove(key: string): Result<void, string>;
}

interface Pkce {
  verifier: string;
  challenge: string;
  method: "S256";
}

interface CallbackSession {
  readonly redirectUri: string;
  waitForCode(expectedState: string, signal?: AbortSignal): Promise<Result<string, OAuthError>>;
  close(): void;
}

interface CallbackPort {
  listen(port: number): Promise<Result<CallbackSession, OAuthError>>;
}

interface AuthorizeDeps {
  network: NetworkPort;
  clock: Clock;
  store: TokenStore;
  callback: CallbackPort;
  random: (length: number) => Uint8Array;
  openUrl?: (url: string) => void;
}

interface AuthorizeOptions {
  serverName: string;
  server: OAuthServer;
  callbackPort: number;
  signal?: AbortSignal;
}

interface OAuthClientConfig {
  callbackPort: number;
  clientMetadataUrl?: string;
  clientSecret?: string;
  tokenStorePath: string;
}

const MAX_PORT = 65535;
const REDACTED = "[redacted]";

function base64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

/** Tworzy parę PKCE: weryfikator z losowych bajtów i wyzwanie jako base64url(SHA-256). */
function createPkce(random: (length: number) => Uint8Array): Pkce {
  const verifier = base64url(random(32));
  const challenge = base64url(new Uint8Array(createHash("sha256").update(verifier).digest()));
  return { verifier, challenge, method: "S256" };
}

/** Losowy identyfikator stanu chroniący przed podstawieniem odpowiedzi logowania. */
function createState(random: (length: number) => Uint8Array): string {
  return base64url(random(16));
}

/** Buduje adres autoryzacji z parametrami PKCE, zakresem i opcjonalnym wskaźnikiem zasobu. */
function buildAuthorizationUrl(server: OAuthServer, redirectUri: string, pkce: Pkce, state: string): string {
  const url = new URL(server.authorizationEndpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", server.clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("code_challenge", pkce.challenge);
  url.searchParams.set("code_challenge_method", pkce.method);
  url.searchParams.set("state", state);
  if (server.scopes !== undefined && server.scopes.length > 0) url.searchParams.set("scope", server.scopes.join(" "));
  if (server.resource !== undefined) url.searchParams.set("resource", server.resource);
  return url.toString();
}

function parseTokenResponse(body: string, now: number): Result<OAuthToken, OAuthError> {
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    return err({ code: "protocol", message: "token endpoint returned invalid JSON" });
  }
  if (typeof data !== "object" || data === null) return err({ code: "protocol", message: "token response is not an object" });
  const record = data as Record<string, unknown>;
  if (typeof record["access_token"] !== "string" || record["access_token"] === "")
    return err({ code: "protocol", message: "token response has no access_token" });
  const token: OAuthToken = { accessToken: record["access_token"] };
  if (typeof record["token_type"] === "string") token.tokenType = record["token_type"];
  if (typeof record["refresh_token"] === "string") token.refreshToken = record["refresh_token"];
  if (typeof record["scope"] === "string") token.scope = record["scope"];
  if (typeof record["expires_in"] === "number" && Number.isFinite(record["expires_in"]))
    token.expiresAt = now + Math.trunc(record["expires_in"]) * 1000;
  return ok(token);
}

async function requestToken(
  deps: AuthorizeDeps,
  server: OAuthServer,
  form: Record<string, string>,
  signal?: AbortSignal,
): Promise<Result<OAuthToken, OAuthError>> {
  const body = new URLSearchParams(form).toString();
  const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" };
  let response;
  try {
    response = await deps.network.fetch(server.tokenEndpoint, { method: "POST", headers, body, ...(signal ? { signal } : {}) });
  } catch (error) {
    return err({ code: "network", message: error instanceof Error ? error.message : String(error) });
  }
  if (response.status === 401 || response.status === 403)
    return err({ code: "unauthorized", message: `token endpoint rejected the request (${response.status})` });
  if (response.status < 200 || response.status >= 300)
    return err({ code: "network", message: `token endpoint returned status ${response.status}` });
  let text: string;
  try {
    text = await response.text();
  } catch (error) {
    return err({ code: "network", message: error instanceof Error ? error.message : String(error) });
  }
  return parseTokenResponse(text, deps.clock.now());
}

function withClientSecret(form: Record<string, string>, server: OAuthServer): Record<string, string> {
  return server.clientSecret !== undefined && server.clientSecret !== "" ? { ...form, client_secret: server.clientSecret } : form;
}

/** Wymienia kod autoryzacji na token dostępu z weryfikatorem PKCE. */
function exchangeCode(
  deps: AuthorizeDeps,
  server: OAuthServer,
  params: { code: string; redirectUri: string; verifier: string },
  signal?: AbortSignal,
): Promise<Result<OAuthToken, OAuthError>> {
  const form = withClientSecret(
    { grant_type: "authorization_code", code: params.code, redirect_uri: params.redirectUri, client_id: server.clientId, code_verifier: params.verifier },
    server,
  );
  return requestToken(deps, server, form, signal);
}

/** Odświeża token na podstawie refresh_token i zapamiętuje nowy token w magazynie. */
async function refreshStoredToken(
  deps: AuthorizeDeps,
  serverName: string,
  server: OAuthServer,
  signal?: AbortSignal,
): Promise<Result<OAuthToken, OAuthError>> {
  const current = deps.store.get(serverName);
  if (current?.refreshToken === undefined) return err({ code: "config", message: "no refresh_token stored for this server" });
  const form = withClientSecret({ grant_type: "refresh_token", refresh_token: current.refreshToken, client_id: server.clientId }, server);
  const refreshed = await requestToken(deps, server, form, signal);
  if (!refreshed.ok) return refreshed;
  const merged: OAuthToken = { ...refreshed.value, refreshToken: refreshed.value.refreshToken ?? current.refreshToken };
  const stored = deps.store.set(serverName, merged);
  return stored.ok ? ok(merged) : err({ code: "store", message: stored.error });
}

/** Przeprowadza logowanie kodem autoryzacji przez port zwrotny i zapisuje token. */
async function authorize(deps: AuthorizeDeps, options: AuthorizeOptions): Promise<Result<OAuthToken, OAuthError>> {
  const pkce = createPkce(deps.random);
  const state = createState(deps.random);
  const opened = await deps.callback.listen(options.callbackPort);
  if (!opened.ok) return opened;
  const session = opened.value;
  try {
    deps.openUrl?.(buildAuthorizationUrl(options.server, session.redirectUri, pkce, state));
    const code = await session.waitForCode(state, options.signal);
    if (!code.ok) return code;
    const token = await exchangeCode(deps, options.server, { code: code.value, redirectUri: session.redirectUri, verifier: pkce.verifier }, options.signal);
    if (!token.ok) return token;
    const stored = deps.store.set(options.serverName, token.value);
    return stored.ok ? token : err({ code: "store", message: stored.error });
  } finally {
    session.close();
  }
}

/** Czy token wygasł względem podanego czasu z zapasem na zegar. */
function tokenExpired(token: OAuthToken, now: number, skewMs = 0): boolean {
  return token.expiresAt !== undefined && token.expiresAt - skewMs <= now;
}

/** Zwraca ważny token z magazynu albo nic, gdy brak go lub wygasł. */
function loadValidToken(store: TokenStore, serverName: string, now: number, skewMs = 0): OAuthToken | undefined {
  const token = store.get(serverName);
  if (token === undefined || tokenExpired(token, now, skewMs)) return undefined;
  return token;
}

/** Zastępuje wartość sekretu stałą maską; wartość pusta pozostaje pusta. */
function redactSecret(value: string | undefined): string {
  return value !== undefined && value !== "" ? REDACTED : "";
}

/** Zredagowany obraz tokenu do podglądu: wartości access i refresh zamaskowane. */
function redactToken(token: OAuthToken): Record<string, unknown> {
  return {
    accessToken: redactSecret(token.accessToken),
    ...(token.refreshToken !== undefined ? { refreshToken: REDACTED } : {}),
    ...(token.tokenType !== undefined ? { tokenType: token.tokenType } : {}),
    ...(token.scope !== undefined ? { scope: token.scope } : {}),
    ...(token.expiresAt !== undefined ? { expiresAt: token.expiresAt } : {}),
  };
}

/** Zredagowany obraz konfiguracji serwera: sekret klienta zamaskowany. */
function redactServer(server: OAuthServer): Record<string, unknown> {
  return {
    authorizationEndpoint: server.authorizationEndpoint,
    tokenEndpoint: server.tokenEndpoint,
    clientId: server.clientId,
    ...(server.scopes !== undefined ? { scopes: server.scopes } : {}),
    ...(server.clientSecret !== undefined ? { clientSecret: redactSecret(server.clientSecret) } : {}),
    ...(server.clientMetadataUrl !== undefined ? { clientMetadataUrl: server.clientMetadataUrl } : {}),
  };
}

function expandHome(path: string, home: string): string {
  return path === "~" || path.startsWith("~/") ? home + path.slice(1) : path;
}

/** Odczytuje konfigurację OAuth; port spoza zakresu 0..65535 oznacza port efemeryczny (0). */
function readOAuthConfig(env: EnvSource, home: string = homedir()): OAuthClientConfig {
  const values = readProgramsOauth(env);
  const port = Number.isFinite(values.CALLBACK_PORT) && values.CALLBACK_PORT >= 0 && values.CALLBACK_PORT <= MAX_PORT ? Math.trunc(values.CALLBACK_PORT) : 0;
  return {
    callbackPort: port,
    ...(values.CLIENT_METADATA_URL !== undefined ? { clientMetadataUrl: values.CLIENT_METADATA_URL } : {}),
    ...(values.CLIENT_SECRET !== undefined ? { clientSecret: values.CLIENT_SECRET } : {}),
    tokenStorePath: expandHome(values.TOKEN_STORE, home),
  };
}

type TokenData = Record<string, OAuthToken>;

function loadTokenData(path: string): TokenData {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as TokenData) : {};
  } catch {
    return {};
  }
}

function tokenStoreFrom(data: TokenData, persist: (data: TokenData) => Result<void, string>): TokenStore {
  return {
    get: (key) => (Object.hasOwn(data, key) ? data[key] : undefined),
    set: (key, token) => {
      data[key] = token;
      return persist(data);
    },
    remove: (key) => {
      delete data[key];
      return persist(data);
    },
  };
}

/** Magazyn tokenów tylko w pamięci; używany w testach. */
function memoryTokenStore(initial: TokenData = {}): TokenStore {
  return tokenStoreFrom(structuredClone(initial), () => ok(undefined));
}

/** Magazyn tokenów utrwalany w pliku JSON z prawami 0600; katalog tworzony przy zapisie. */
function fileTokenStore(path: string): TokenStore {
  const persist = (data: TokenData): Result<void, string> => {
    try {
      mkdirSync(dirname(path), { recursive: true });
      writeFileAtomicSync(path, JSON.stringify(data, null, 2), { mode: 0o600 });
      return ok(undefined);
    } catch (error) {
      return err(error instanceof Error ? error.message : String(error));
    }
  };
  return tokenStoreFrom(loadTokenData(path), persist);
}

/** Otwiera plikowy magazyn tokenów dla bieżącego środowiska. */
function openTokenStore(env: EnvSource, home: string = homedir()): TokenStore {
  return fileTokenStore(readOAuthConfig(env, home).tokenStorePath);
}

export {
  authorize,
  buildAuthorizationUrl,
  createPkce,
  createState,
  exchangeCode,
  expandHome,
  fileTokenStore,
  loadValidToken,
  memoryTokenStore,
  openTokenStore,
  parseTokenResponse,
  readOAuthConfig,
  redactSecret,
  redactServer,
  redactToken,
  refreshStoredToken,
  tokenExpired,
};
export type {
  AuthorizeDeps,
  AuthorizeOptions,
  CallbackPort,
  CallbackSession,
  OAuthClientConfig,
  OAuthError,
  OAuthServer,
  OAuthToken,
  Pkce,
  TokenStore,
};
