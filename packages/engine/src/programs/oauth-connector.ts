// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/programs/oauth-connector.ts
// Responsibility:   moduł łączy prymitywy logowania OAuth z połączeniami sieciowymi connectorów MCP. Wykrywa adresy serwera autoryzacji z metadanych zasobu chronionego i serwera autoryzacji (metadane zasobu wskazane w nagłówku wyzwania albo pod adresem well-known), dołącza token dostępu do żądań connectora, odświeża wygasły token przez token odświeżenia, a po odpowiedzi 401 ponawia żądanie jeden raz po odświeżeniu albo po interaktywnym logowaniu. Adresy serwera autoryzacji, identyfikator klienta, sekret klienta i port wywołania zwrotnego pochodzą z konfiguracji (DANACO_PROGRAMS_OAUTH_*) albo z opcji wywołującego; moduł nie zawiera stałych adresów ani poświadczeń.
// Dependencies:     moduł korzysta z funkcji err i ok oraz typów Clock i Result modułu shared, z typu EnvSource modułu config oraz z prymitywów logowania modułu oauth i typów portu sieciowego.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { err, ok } from "@danaco-code-cli/shared/index.ts";
import type { Clock, Result } from "@danaco-code-cli/shared/index.ts";
import {
  authorize,
  loadValidToken,
  redactToken,
  refreshStoredToken,
} from "./oauth.ts";
import type {
  AuthorizeDeps,
  CallbackPort,
  OAuthClientConfig,
  OAuthError,
  OAuthServer,
  OAuthToken,
  TokenStore,
} from "./oauth.ts";
import type { HttpResponsePort, NetworkPort } from "./transport-types.ts";

/** To parametry wyzwania uwierzytelnienia odczytane z nagłówka odpowiedzi 401: adres metadanych zasobu i zakres. */
interface OAuthChallenge {
  resourceMetadata?: string;
  scope?: string;
}

/** To wynik wykrywania: konfiguracja serwera OAuth bez identyfikatora klienta oraz zakresy ogłoszone przez serwer. */
interface DiscoveredOAuth {
  authorizationEndpoint: string;
  tokenEndpoint: string;
  scopes?: string[];
  resource: string;
}

/** To opcje logowania interaktywnego: port wywołania zwrotnego, generator losowy oraz opcjonalne otwarcie adresu. */
interface InteractiveLogin {
  callback: CallbackPort;
  random: (length: number) => Uint8Array;
  openUrl?: (url: string) => void;
}

/** To opcje OAuth połączenia: magazyn tokenów, konfiguracja klienta, jawne serwery, logowanie interaktywne i zapas czasu. */
interface ConnectorOAuthOptions {
  store: TokenStore;
  config?: OAuthClientConfig;
  servers?: Record<string, Partial<OAuthServer>>;
  interactive?: InteractiveLogin;
  refreshSkewMs?: number;
}

/** To zależności uwierzytelniania connectora: port sieciowy, zegar oraz opcje OAuth. */
interface ConnectorAuthDeps {
  network: NetworkPort;
  clock: Clock;
  options: ConnectorOAuthOptions;
}

/** To uwierzytelnianie jednego connectora: nagłówek autoryzacji, odzyskiwanie po 401, logowanie i wylogowanie. */
interface ConnectorAuth {
  readonly serverName: string;
  authorizationHeader(signal?: AbortSignal): Promise<string | undefined>;
  recover(challenge: string | undefined, signal?: AbortSignal): Promise<boolean>;
  login(signal?: AbortSignal): Promise<Result<OAuthToken, OAuthError>>;
  logout(): Result<void, string>;
  status(): Record<string, unknown>;
}

const DEFAULT_SKEW_MS = 30_000;
const WELL_KNOWN_RESOURCE = "/.well-known/oauth-protected-resource";
const WELL_KNOWN_SERVER = "/.well-known/oauth-authorization-server";
const WELL_KNOWN_OPENID = "/.well-known/openid-configuration";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = value.filter((item): item is string => typeof item === "string" && item !== "");
  return items.length > 0 ? items : undefined;
}

/**
 * Odczytuje parametry wyzwania z nagłówka uwierzytelnienia odpowiedzi: adres metadanych zasobu
 * chronionego oraz wymagany zakres. Brak nagłówka albo brak parametrów zwraca pusty opis.
 *
 * @param header Wartość nagłówka uwierzytelnienia odpowiedzi albo wartość nieokreślona.
 * @returns Opis wyzwania z opcjonalnym adresem metadanych i zakresem.
 */
function parseChallenge(header: string | undefined): OAuthChallenge {
  const challenge: OAuthChallenge = {};
  if (header === undefined) return challenge;
  for (const match of header.matchAll(/([A-Za-z_][A-Za-z0-9_-]*)\s*=\s*"([^"]*)"/g)) {
    if (match[1] === "resource_metadata" && match[2] !== undefined && match[2] !== "") challenge.resourceMetadata = match[2];
    if (match[1] === "scope" && match[2] !== undefined && match[2] !== "") challenge.scope = match[2];
  }
  return challenge;
}

async function fetchJson(network: NetworkPort, url: string, signal?: AbortSignal): Promise<unknown> {
  let response: HttpResponsePort;
  try {
    response = await network.fetch(url, { method: "GET", headers: { Accept: "application/json" }, ...(signal ? { signal } : {}) });
  } catch {
    return undefined;
  }
  if (response.status < 200 || response.status >= 300) return undefined;
  try {
    return JSON.parse(await response.text()) as unknown;
  } catch {
    return undefined;
  }
}

function wellKnownUrls(base: URL, suffix: string): string[] {
  const path = base.pathname === "/" ? "" : base.pathname.replace(/\/+$/g, "");
  const urls = [`${base.origin}${suffix}${path}`];
  if (path !== "") urls.push(`${base.origin}${suffix}`);
  return urls;
}

function canonicalResource(url: URL): string {
  const copy = new URL(url.href);
  copy.hash = "";
  return copy.href.replace(/\/$/g, "");
}

/**
 * Wykrywa adresy serwera autoryzacji dla zasobu chronionego. Najpierw odczytuje metadane zasobu (adres
 * z wyzwania albo adres well-known), z nich wybiera serwer autoryzacji, a następnie odczytuje metadane
 * serwera autoryzacji. Gdy zasób nie publikuje metadanych, serwerem autoryzacji jest źródło zasobu.
 *
 * @param network Port sieciowy używany do odczytu metadanych.
 * @param resourceUrl Adres zasobu chronionego, czyli adres connectora MCP.
 * @param challenge Parametry wyzwania uwierzytelnienia, gdy są znane.
 * @param signal Opcjonalny sygnał przerwania odczytu.
 * @returns Wynik pomyślny z wykrytymi adresami albo wynik błędu OAuth.
 */
async function discoverOAuthServer(
  network: NetworkPort,
  resourceUrl: string,
  challenge: OAuthChallenge = {},
  signal?: AbortSignal,
): Promise<Result<DiscoveredOAuth, OAuthError>> {
  let resource: URL;
  try {
    resource = new URL(resourceUrl);
  } catch {
    return err({ code: "config", message: `invalid connector URL ${JSON.stringify(resourceUrl)}` });
  }
  const resourceCandidates = challenge.resourceMetadata !== undefined ? [challenge.resourceMetadata] : wellKnownUrls(resource, WELL_KNOWN_RESOURCE);
  let metadata: Record<string, unknown> | undefined;
  for (const candidate of resourceCandidates) {
    const body = await fetchJson(network, candidate, signal);
    if (isRecord(body)) {
      metadata = body;
      break;
    }
  }
  const issuers = stringList(metadata?.["authorization_servers"]);
  let issuer: URL;
  try {
    issuer = new URL(issuers?.[0] ?? resource.origin);
  } catch {
    return err({ code: "protocol", message: "protected resource metadata lists an invalid authorization server" });
  }
  const serverCandidates = [...wellKnownUrls(issuer, WELL_KNOWN_SERVER), ...wellKnownUrls(issuer, WELL_KNOWN_OPENID)];
  for (const candidate of serverCandidates) {
    const body = await fetchJson(network, candidate, signal);
    if (!isRecord(body)) continue;
    const authorizationEndpoint = body["authorization_endpoint"];
    const tokenEndpoint = body["token_endpoint"];
    if (typeof authorizationEndpoint !== "string" || typeof tokenEndpoint !== "string") continue;
    const advertised = stringList(metadata?.["scopes_supported"]) ?? stringList(body["scopes_supported"]);
    const scopes = challenge.scope !== undefined ? challenge.scope.split(/\s+/).filter((item) => item !== "") : advertised;
    const declared = metadata?.["resource"];
    return ok({
      authorizationEndpoint,
      tokenEndpoint,
      ...(scopes !== undefined ? { scopes } : {}),
      resource: typeof declared === "string" && declared !== "" ? declared : canonicalResource(resource),
    });
  }
  return err({ code: "protocol", message: `no authorization server metadata found for ${issuer.origin}` });
}

function randomBytes(length: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(length));
}

const noCallback: CallbackPort = {
  listen: async () => err({ code: "config", message: "interactive login is not available for this connector" }),
};

/**
 * Tworzy uwierzytelnianie jednego connectora MCP. Token jest pobierany z magazynu pod nazwą serwera,
 * wygasły token jest odświeżany tokenem odświeżenia (jedno odświeżenie naraz), a logowanie interaktywne
 * jest dostępne tylko wtedy, gdy opcje zawierają port wywołania zwrotnego.
 *
 * @param serverName Nazwa serwera będąca kluczem w magazynie tokenów.
 * @param resourceUrl Adres connectora MCP, dla którego pozyskiwany jest token.
 * @param deps Zależności: port sieciowy, zegar oraz opcje OAuth.
 * @returns Uwierzytelnianie connectora.
 */
function createConnectorAuth(serverName: string, resourceUrl: string, deps: ConnectorAuthDeps): ConnectorAuth {
  const { options } = deps;
  const skew = options.refreshSkewMs ?? DEFAULT_SKEW_MS;
  const explicit = options.servers?.[serverName];
  const clientId = explicit?.clientId ?? options.config?.clientMetadataUrl;
  const clientSecret = explicit?.clientSecret ?? options.config?.clientSecret;
  let resolved: OAuthServer | undefined;
  let refreshing: Promise<boolean> | undefined;
  let loggingIn: Promise<Result<OAuthToken, OAuthError>> | undefined;

  const authorizeDeps = (): AuthorizeDeps => ({
    network: deps.network,
    clock: deps.clock,
    store: options.store,
    callback: options.interactive?.callback ?? noCallback,
    random: options.interactive?.random ?? randomBytes,
    ...(options.interactive?.openUrl !== undefined ? { openUrl: options.interactive.openUrl } : {}),
  });

  const resolveServer = async (challenge: OAuthChallenge, signal?: AbortSignal): Promise<Result<OAuthServer, OAuthError>> => {
    if (resolved !== undefined) return ok(resolved);
    if (clientId === undefined || clientId === "")
      return err({ code: "config", message: "no OAuth client identifier is configured (DANACO_CODE_CLI_PROGRAMS_OAUTH_CLIENT_METADATA_URL or an explicit server entry)" });
    let server: OAuthServer;
    if (explicit?.authorizationEndpoint !== undefined && explicit.tokenEndpoint !== undefined) {
      server = {
        authorizationEndpoint: explicit.authorizationEndpoint,
        tokenEndpoint: explicit.tokenEndpoint,
        clientId,
        ...(explicit.scopes !== undefined ? { scopes: explicit.scopes } : {}),
        ...(explicit.resource !== undefined ? { resource: explicit.resource } : {}),
      };
    } else {
      const discovered = await discoverOAuthServer(deps.network, resourceUrl, challenge, signal);
      if (!discovered.ok) return discovered;
      const scopes = explicit?.scopes ?? discovered.value.scopes;
      server = {
        authorizationEndpoint: discovered.value.authorizationEndpoint,
        tokenEndpoint: discovered.value.tokenEndpoint,
        clientId,
        ...(scopes !== undefined ? { scopes } : {}),
        resource: explicit?.resource ?? discovered.value.resource,
      };
    }
    if (clientSecret !== undefined && clientSecret !== "") server.clientSecret = clientSecret;
    if (options.config?.clientMetadataUrl !== undefined) server.clientMetadataUrl = options.config.clientMetadataUrl;
    resolved = server;
    return ok(server);
  };

  const refresh = async (challenge: OAuthChallenge, signal?: AbortSignal): Promise<boolean> => {
    if (options.store.get(serverName)?.refreshToken === undefined) return false;
    const server = await resolveServer(challenge, signal);
    if (!server.ok) return false;
    return (await refreshStoredToken(authorizeDeps(), serverName, server.value, signal)).ok;
  };

  const sharedRefresh = (challenge: OAuthChallenge, signal?: AbortSignal): Promise<boolean> => {
    refreshing ??= refresh(challenge, signal).finally(() => {
      refreshing = undefined;
    });
    return refreshing;
  };

  const login = (signal?: AbortSignal): Promise<Result<OAuthToken, OAuthError>> => {
    loggingIn ??= (async (): Promise<Result<OAuthToken, OAuthError>> => {
      if (options.interactive === undefined) return err({ code: "config", message: "interactive login is not available for this connector" });
      const server = await resolveServer({}, signal);
      if (!server.ok) return server;
      const callbackPort = options.config?.callbackPort ?? 0;
      return authorize(authorizeDeps(), { serverName, server: server.value, callbackPort, ...(signal ? { signal } : {}) });
    })().finally(() => {
      loggingIn = undefined;
    });
    return loggingIn;
  };

  return {
    serverName,
    async authorizationHeader(signal) {
      const stored = options.store.get(serverName);
      if (stored === undefined) return undefined;
      if (loadValidToken(options.store, serverName, deps.clock.now(), skew) === undefined && !(await sharedRefresh({}, signal))) return undefined;
      const current = options.store.get(serverName);
      return current === undefined ? undefined : `Bearer ${current.accessToken}`;
    },
    async recover(header, signal) {
      if (await sharedRefresh(parseChallenge(header), signal)) return true;
      if (options.interactive === undefined) return false;
      return (await login(signal)).ok;
    },
    login,
    logout: () => options.store.remove(serverName),
    status() {
      const token = options.store.get(serverName);
      return token === undefined ? { server: serverName, authenticated: false } : { server: serverName, authenticated: true, token: redactToken(token) };
    },
  };
}

function hasAuthorization(headers: Record<string, string>): boolean {
  return Object.keys(headers).some((name) => name.toLowerCase() === "authorization");
}

/**
 * Opakowuje port sieciowy uwierzytelnianiem connectora: dołącza nagłówek autoryzacji, gdy żądanie nie
 * niesie własnego, a po odpowiedzi 401 odzyskuje poświadczenia i ponawia żądanie jeden raz. Połączenie
 * gniazda sieciowego otrzymuje nagłówek autoryzacji bez ponawiania.
 *
 * @param base Port sieciowy, który wykonuje właściwe operacje.
 * @param auth Uwierzytelnianie connectora, dla którego port jest opakowywany.
 * @returns Port sieciowy z uwierzytelnianiem.
 */
function withConnectorAuth(base: NetworkPort, auth: ConnectorAuth): NetworkPort {
  return {
    async fetch(url, init) {
      if (hasAuthorization(init.headers)) return base.fetch(url, init);
      const header = await auth.authorizationHeader(init.signal);
      const first = await base.fetch(url, header === undefined ? init : { ...init, headers: { ...init.headers, Authorization: header } });
      if (first.status !== 401) return first;
      if (!(await auth.recover(first.header("www-authenticate"), init.signal))) return first;
      const retried = await auth.authorizationHeader(init.signal);
      return retried === undefined ? first : base.fetch(url, { ...init, headers: { ...init.headers, Authorization: retried } });
    },
    async connectWebSocket(url, protocols, headers) {
      const header = hasAuthorization(headers) ? undefined : await auth.authorizationHeader();
      return base.connectWebSocket(url, protocols, header === undefined ? headers : { ...headers, Authorization: header });
    },
  };
}

export { createConnectorAuth, discoverOAuthServer, parseChallenge, withConnectorAuth };
export type { ConnectorAuth, ConnectorAuthDeps, ConnectorOAuthOptions, DiscoveredOAuth, InteractiveLogin, OAuthChallenge };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
