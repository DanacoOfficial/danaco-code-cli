// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/programs/oauth.ts
// Responsibility:   moduł przeprowadza logowanie OAuth do serwerów programowych metodą kodu autoryzacji z mechanizmem PKCE przez port wywołania zwrotnego, wymienia kod autoryzacji na token dostępu oraz odświeża token przez dostarczony dostęp sieciowy, a tokeny utrwala w pliku z prawami dostępu 0600. Wartości poufne są maskowane w obrazie przeznaczonym do podglądu, aby żaden token nie został ujawniony w postaci jawnej.
// Dependencies:     moduł korzysta z funkcji createHash modułu node:crypto, z funkcji systemu plików modułu node:fs, z funkcji dirname modułu node:path, z funkcji homedir modułu node:os, z funkcji err, ok i writeFileAtomicSync oraz typów Clock i Result modułu shared, z typu EnvSource modułu config, z typu portu sieciowego oraz z odczytu konfiguracji OAuth.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { resolvePlatformPaths } from "@danaco-code-cli/config/platform.ts";
import { homedir } from "node:os";
import { DanacoError, err, ok, writeFileAtomicSync } from "@danaco-code-cli/shared/index.ts";
import type { Clock, Result } from "@danaco-code-cli/shared/index.ts";
import type { EnvSource } from "@danaco-code-cli/config/index.ts";
import type { NetworkPort } from "./transport-types.ts";
import { readProgramsOauth } from "./mcp-keys.ts";

/** Typ dotyczy: kod błędu OAuth klasyfikujący przyczynę niepowodzenia logowania albo operacji na magazynie tokenów. */
type OAuthErrorCode = "network" | "unauthorized" | "protocol" | "config" | "state_mismatch" | "store";

/** Typ dotyczy: błąd OAuth: kod oraz komunikat. */
interface OAuthError {
  code: OAuthErrorCode;
  message: string;
}

/** Typ dotyczy: token OAuth: token dostępu oraz opcjonalny typ, token odświeżenia, czas wygaśnięcia i zakres. */
interface OAuthToken {
  accessToken: string;
  tokenType?: string;
  refreshToken?: string;
  expiresAt?: number;
  scope?: string;
}

/** Typ dotyczy: konfiguracja serwera OAuth: adresy autoryzacji i tokenu, identyfikator klienta oraz opcjonalne zakresy, sekret klienta, adres metadanych i wskazanie zasobu. */
interface OAuthServer {
  authorizationEndpoint: string;
  tokenEndpoint: string;
  clientId: string;
  scopes?: string[];
  clientSecret?: string;
  clientMetadataUrl?: string;
  resource?: string;
}

/** Typ dotyczy: magazyn tokenów OAuth: odczyt, zapis oraz usunięcie tokenu po kluczu serwera. */
interface TokenStore {
  get(key: string): OAuthToken | undefined;
  set(key: string, token: OAuthToken): Result<void, string>;
  remove(key: string): Result<void, string>;
}

/** Para PKCE: weryfikator, wyzwanie oraz metoda wyzwania. */
interface Pkce {
  verifier: string;
  challenge: string;
  method: "S256";
}

/** Typ dotyczy: sesja wywołania zwrotnego: adres przekierowania, oczekiwanie na kod autoryzacji oraz zamknięcie sesji. */
interface CallbackSession {
  readonly redirectUri: string;
  waitForCode(expectedState: string, signal?: AbortSignal): Promise<Result<string, OAuthError>>;
  close(): void;
}

/** Typ dotyczy: port wywołania zwrotnego nasłuchujący na wskazanym porcie i zwracający sesję wywołania zwrotnego. */
interface CallbackPort {
  listen(port: number): Promise<Result<CallbackSession, OAuthError>>;
}

/** Typ dotyczy: zależności logowania: dostęp sieciowy, zegar, magazyn tokenów, port wywołania zwrotnego, generator losowy oraz opcjonalne otwarcie adresu. */
interface AuthorizeDeps {
  network: NetworkPort;
  clock: Clock;
  store: TokenStore;
  callback: CallbackPort;
  random: (length: number) => Uint8Array;
  openUrl?: (url: string) => void;
}

/** Typ dotyczy: opcje logowania: nazwa serwera, konfiguracja serwera OAuth, port wywołania zwrotnego oraz opcjonalny sygnał przerwania. */
interface AuthorizeOptions {
  serverName: string;
  server: OAuthServer;
  callbackPort: number;
  signal?: AbortSignal;
}

/** Typ dotyczy: konfiguracja klienta OAuth: port wywołania zwrotnego, opcjonalny adres metadanych i sekret klienta oraz ścieżka magazynu tokenów. */
interface OAuthClientConfig {
  callbackPort: number;
  clientMetadataUrl?: string;
  clientSecret?: string;
  tokenStorePath: string;
}

const MAX_PORT = 65535;
const REDACTED = "[redacted]";

/** Pola konfiguracji serwera OAuth, których brak uniemożliwia daną operację. */
type OAuthServerField = "authorizationEndpoint" | "tokenEndpoint" | "clientId";

/** Zwraca prawdę, gdy napis jest bezwzględnym adresem http albo https. */
function isHttpUrl(value: string): boolean {
  try {
    const protocol = new URL(value).protocol;
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Sprawdza kompletność konfiguracji serwera OAuth przed rozpoczęciem operacji. Code CLI nie ma
 * wbudowanego serwera OAuth dla serwerów programowych: adresy i identyfikator klienta pochodzą wyłącznie
 * z konfiguracji serwera. Brak albo niepoprawna wartość kończy się jawnym błędem konfiguracji z instrukcją
 * zamiast wyjątku adresu albo żądania pod nieokreślony adres.
 *
 * @param server Konfiguracja serwera OAuth poddawana sprawdzeniu.
 * @param required Pola wymagane przez operację.
 * @returns Wynik pomyślny albo błąd konfiguracji wskazujący brakujące pole.
 */
function validateOAuthServer(server: OAuthServer, required: readonly OAuthServerField[]): Result<void, OAuthError> {
  for (const field of required) {
    const value = (server as Partial<Record<OAuthServerField, unknown>>)[field];
    const valid = typeof value === "string" && value.trim() !== "" && (field === "clientId" || isHttpUrl(value));
    if (!valid)
      return err({
        code: "config",
        message: `OAuth server configuration is incomplete: ${field} is ${field === "clientId" ? "missing" : "missing or not an absolute http(s) URL"}; set it in the definition of the program server (the Code CLI has no built-in OAuth server for program servers).`,
      });
  }
  return ok(undefined);
}

function base64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

/**
 * Tworzy parę PKCE: weryfikator z losowych bajtów oraz wyzwanie jako zakodowany skrót weryfikatora.
 *
 * @param random Generator bajtów losowych o zadanej długości.
 * @returns Para PKCE z weryfikatorem, wyzwaniem oraz metodą wyzwania.
 */
function createPkce(random: (length: number) => Uint8Array): Pkce {
  const verifier = base64url(random(32));
  const challenge = base64url(new Uint8Array(createHash("sha256").update(verifier).digest()));
  return { verifier, challenge, method: "S256" };
}

/**
 * Tworzy losowy identyfikator stanu chroniący przed podstawieniem odpowiedzi logowania.
 *
 * @param random Generator bajtów losowych o zadanej długości.
 * @returns Losowy identyfikator stanu.
 */
function createState(random: (length: number) => Uint8Array): string {
  return base64url(random(16));
}

/**
 * Buduje adres autoryzacji z parametrami PKCE, identyfikatorem stanu, zakresem oraz opcjonalnym wskazaniem zasobu.
 *
 * @param server Konfiguracja serwera OAuth zawierająca adres autoryzacji oraz identyfikator klienta.
 * @param redirectUri Adres przekierowania, pod który serwer autoryzacji zwróci kod.
 * @param pkce Para PKCE, z której pobierane są wyzwanie oraz metoda wyzwania.
 * @param state Identyfikator stanu dołączany do adresu autoryzacji.
 * @returns Adres autoryzacji w postaci łańcucha znaków.
 */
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

/**
 * Parsuje odpowiedź serwera tokenu na token OAuth, wyznaczając czas wygaśnięcia na podstawie czasu
 * bieżącego oraz podanego okresu ważności. Niepoprawny format albo brak tokenu dostępu zwraca błąd protokołu.
 *
 * @param body Treść odpowiedzi serwera tokenu w formacie JSON.
 * @param now Czas bieżący w milisekundach używany do wyznaczenia czasu wygaśnięcia.
 * @returns Wynik pomyślny z tokenem OAuth albo wynik błędu OAuth.
 */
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

/**
 * Wymienia kod autoryzacji na token dostępu, dołączając weryfikator PKCE oraz, gdy jest dostępny, sekret klienta.
 *
 * @param deps Zależności logowania udostępniające dostęp sieciowy oraz zegar.
 * @param server Konfiguracja serwera OAuth zawierająca adres tokenu oraz identyfikator klienta.
 * @param params Parametry wymiany: kod autoryzacji, adres przekierowania oraz weryfikator PKCE.
 * @param signal Opcjonalny sygnał przerwania żądania.
 * @returns Wynik pomyślny z tokenem OAuth albo wynik błędu OAuth.
 */
function exchangeCode(
  deps: AuthorizeDeps,
  server: OAuthServer,
  params: { code: string; redirectUri: string; verifier: string },
  signal?: AbortSignal,
): Promise<Result<OAuthToken, OAuthError>> {
  const complete = validateOAuthServer(server, ["tokenEndpoint", "clientId"]);
  if (!complete.ok) return Promise.resolve(complete);
  const form = withClientSecret(
    { grant_type: "authorization_code", code: params.code, redirect_uri: params.redirectUri, client_id: server.clientId, code_verifier: params.verifier },
    server,
  );
  return requestToken(deps, server, form, signal);
}

/**
 * Odświeża token na podstawie zapisanego tokenu odświeżenia i zapisuje nowy token w magazynie. Brak
 * tokenu odświeżenia zwraca błąd konfiguracji, a niepowodzenie zapisu zwraca błąd magazynu.
 *
 * @param deps Zależności logowania udostępniające dostęp sieciowy, zegar oraz magazyn tokenów.
 * @param serverName Nazwa serwera, dla którego odświeżany jest token.
 * @param server Konfiguracja serwera OAuth zawierająca adres tokenu oraz identyfikator klienta.
 * @param signal Opcjonalny sygnał przerwania żądania.
 * @returns Wynik pomyślny z odświeżonym tokenem albo wynik błędu OAuth.
 */
async function refreshStoredToken(
  deps: AuthorizeDeps,
  serverName: string,
  server: OAuthServer,
  signal?: AbortSignal,
): Promise<Result<OAuthToken, OAuthError>> {
  const complete = validateOAuthServer(server, ["tokenEndpoint", "clientId"]);
  if (!complete.ok) return complete;
  const current = deps.store.get(serverName);
  if (current?.refreshToken === undefined) return err({ code: "config", message: "no refresh_token stored for this server" });
  const form = withClientSecret({ grant_type: "refresh_token", refresh_token: current.refreshToken, client_id: server.clientId }, server);
  const refreshed = await requestToken(deps, server, form, signal);
  if (!refreshed.ok) return refreshed;
  const merged: OAuthToken = { ...refreshed.value, refreshToken: refreshed.value.refreshToken ?? current.refreshToken };
  const stored = deps.store.set(serverName, merged);
  return stored.ok ? ok(merged) : err({ code: "store", message: stored.error });
}

/**
 * Przeprowadza logowanie metodą kodu autoryzacji przez port wywołania zwrotnego: otwiera sesję, buduje
 * adres autoryzacji, oczekuje na kod, wymienia go na token i zapisuje token w magazynie. Sesja wywołania
 * zwrotnego jest zamykana niezależnie od wyniku.
 *
 * @param deps Zależności logowania udostępniające dostęp sieciowy, zegar, magazyn, port i generator losowy.
 * @param options Opcje logowania obejmujące nazwę serwera, konfigurację serwera oraz port wywołania zwrotnego.
 * @returns Wynik pomyślny z tokenem OAuth albo wynik błędu OAuth.
 */
async function authorize(deps: AuthorizeDeps, options: AuthorizeOptions): Promise<Result<OAuthToken, OAuthError>> {
  const complete = validateOAuthServer(options.server, ["authorizationEndpoint", "tokenEndpoint", "clientId"]);
  if (!complete.ok) return complete;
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

/**
 * Rozstrzyga, czy token wygasł względem podanego czasu z uwzględnieniem zapasu na odchylenie zegara.
 *
 * @param token Token OAuth poddawany sprawdzeniu.
 * @param now Czas bieżący w milisekundach.
 * @param skewMs Zapas na odchylenie zegara w milisekundach.
 * @returns Wartość prawdziwa, gdy token wygasł; w przeciwnym razie wartość fałszywa.
 */
function tokenExpired(token: OAuthToken, now: number, skewMs = 0): boolean {
  return token.expiresAt !== undefined && token.expiresAt - skewMs <= now;
}

/**
 * Zwraca ważny token z magazynu albo wartość nieokreśloną, gdy token nie istnieje lub wygasł.
 *
 * @param store Magazyn tokenów, z którego odczytywany jest token.
 * @param serverName Nazwa serwera, dla którego pobierany jest token.
 * @param now Czas bieżący w milisekundach.
 * @param skewMs Zapas na odchylenie zegara w milisekundach.
 * @returns Ważny token OAuth albo wartość nieokreśloną.
 */
function loadValidToken(store: TokenStore, serverName: string, now: number, skewMs = 0): OAuthToken | undefined {
  const token = store.get(serverName);
  if (token === undefined || tokenExpired(token, now, skewMs)) return undefined;
  return token;
}

/**
 * Zastępuje wartość poufną stałą maską; wartość pusta albo nieokreślona pozostaje pustym łańcuchem znaków.
 *
 * @param value Wartość poufna przeznaczona do zamaskowania.
 * @returns Maska wartości poufnej albo pusty łańcuch znaków.
 */
function redactSecret(value: string | undefined): string {
  return value !== undefined && value !== "" ? REDACTED : "";
}

/**
 * Tworzy obraz tokenu przeznaczony do podglądu, maskując token dostępu oraz token odświeżenia.
 *
 * @param token Token OAuth, którego obraz jest tworzony.
 * @returns Obraz tokenu z zamaskowanymi wartościami poufnymi.
 */
function redactToken(token: OAuthToken): Record<string, unknown> {
  return {
    accessToken: redactSecret(token.accessToken),
    ...(token.refreshToken !== undefined ? { refreshToken: REDACTED } : {}),
    ...(token.tokenType !== undefined ? { tokenType: token.tokenType } : {}),
    ...(token.scope !== undefined ? { scope: token.scope } : {}),
    ...(token.expiresAt !== undefined ? { expiresAt: token.expiresAt } : {}),
  };
}

/**
 * Tworzy obraz konfiguracji serwera OAuth przeznaczony do podglądu, maskując sekret klienta.
 *
 * @param server Konfiguracja serwera OAuth, której obraz jest tworzony.
 * @returns Obraz konfiguracji serwera z zamaskowaną wartością poufną.
 */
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

/**
 * Rozwija przedrostek katalogu domowego w ścieżce: pojedynczy znak tyldy albo tylda z następującym
 * ukośnikiem jest zastępowana podanym katalogiem domowym, a pozostałe ścieżki są zwracane bez zmiany.
 *
 * @param path Ścieżka, w której rozwijany jest przedrostek katalogu domowego.
 * @param home Ścieżka katalogu domowego podstawiana w miejsce przedrostka.
 * @returns Ścieżka z rozwiniętym przedrostkiem katalogu domowego.
 */
function expandHome(path: string, home: string): string {
  return path === "~" || path.startsWith("~/") ? home + path.slice(1) : path;
}

/**
 * Funkcja odczytuje konfigurację klienta OAuth z konfiguracji połączeń z programami; port wywołania zwrotnego
 * spoza dozwolonego zakresu jest sprowadzany do portu efemerycznego.
 *
 * @param env Źródło zmiennych środowiskowych, z którego odczytywana jest konfiguracja.
 * @param home Ścieżka katalogu domowego używana do rozwinięcia ścieżki magazynu tokenów.
 * @returns Konfiguracja klienta OAuth.
 * @throws DanacoError o kodzie PROGRAMS_HOME_UNAVAILABLE, gdy ścieżka magazynu zaczyna się od tyldy, a katalog domowy jest niedostępny; komunikat wskazuje zmienną, w której podaje się ścieżkę bezwzględną.
 */
function readOAuthConfig(env: EnvSource, home: string = homedir()): OAuthClientConfig {
  const values = readProgramsOauth(env);
  if ((values.TOKEN_STORE === "~" || values.TOKEN_STORE.startsWith("~/")) && home === "")
    throw new DanacoError(
      "PROGRAMS_HOME_UNAVAILABLE",
      "The home directory is unavailable, so the token store path cannot be expanded: set DANACO_CODE_CLI_PROGRAMS_OAUTH_TOKEN_STORE to an absolute file path.",
    );
  const port = Number.isFinite(values.CALLBACK_PORT) && values.CALLBACK_PORT >= 0 && values.CALLBACK_PORT <= MAX_PORT ? Math.trunc(values.CALLBACK_PORT) : 0;
  return {
    callbackPort: port,
    ...(values.CLIENT_METADATA_URL !== undefined ? { clientMetadataUrl: values.CLIENT_METADATA_URL } : {}),
    ...(values.CLIENT_SECRET !== undefined ? { clientSecret: values.CLIENT_SECRET } : {}),
    tokenStorePath: values.TOKEN_STORE === "" ? join(resolvePlatformPaths({ env, homeDir: home }).dataHome, "mcp-tokens.json") : expandHome(values.TOKEN_STORE, home),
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

/**
 * Tworzy magazyn tokenów przechowywany wyłącznie w pamięci, stosowany tam, gdzie trwałość nie jest wymagana.
 *
 * @param initial Początkowy zestaw tokenów, kopiowany przy utworzeniu magazynu.
 * @returns Magazyn tokenów działający w pamięci.
 */
function memoryTokenStore(initial: TokenData = {}): TokenStore {
  return tokenStoreFrom(structuredClone(initial), () => ok(undefined));
}

/**
 * Tworzy magazyn tokenów utrwalany w pliku JSON z prawami dostępu 0600; katalog nadrzędny jest tworzony
 * podczas zapisu, a wynik zapisu zgłasza ewentualny błąd operacji na pliku.
 *
 * @param path Ścieżka pliku, w którym utrwalane są tokeny.
 * @returns Magazyn tokenów utrwalany w pliku.
 */
function fileTokenStore(path: string): TokenStore {
  const persist = (data: TokenData): Result<void, string> => {
    try {
      mkdirSync(dirname(path), { recursive: true });
      writeFileAtomicSync(path, JSON.stringify(data, null, 2), { mode: 0o600 });
      return ok(undefined);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      return err(`cannot write the token store ${path}: ${reason}; set DANACO_CODE_CLI_PROGRAMS_OAUTH_TOKEN_STORE to a writable file path`);
    }
  };
  return tokenStoreFrom(loadTokenData(path), persist);
}

/**
 * Otwiera plikowy magazyn tokenów dla ścieżki wyznaczonej z konfiguracji.
 *
 * @param env Źródło zmiennych środowiskowych, z którego odczytywana jest ścieżka magazynu.
 * @param home Ścieżka katalogu domowego używana do rozwinięcia ścieżki magazynu tokenów.
 * @returns Plikowy magazyn tokenów.
 */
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
  validateOAuthServer,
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
