// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: keys (sektor SDK Danaco Code).
// Odpowiedzialność: moduł definiuje grupy zmiennych konfiguracji sektora SDK oraz uwierzytelnienia
//   (SDK, REQUEST, API_GATEWAY, AUTH, ACCOUNT, OAUTH), udostępnia jeden typowany odczyt wszystkich
//   ustawień potoku API oraz tłumaczy alias modelu klienta na nazwę modelu dostawcy.
// Zależności: procedury i typy modułu konfiguracji oraz stałe tożsamości z kontraktu
//   uwierzytelnienia.

import { defineGroup, readGroup, resolveConfig } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";
import { IDENTITY_AGENT_SDK, IDENTITY_CLI, IDENTITY_CLI_IN_SDK } from "./auth-contract.ts";

/** Rozszerzenie grupy SDK: flagi beta, limity czasu, nagłówki własne, monitor strumienia. */
const SDK_WIRE = defineGroup("SDK", {
  API_BETAS: { kind: "list", fallback: [] },
  // Flagi beta toru subskrypcyjnego (OAuth) oraz przełącznik bramki tożsamości; wybór toru poza tym plikiem.
  SUBSCRIPTION_BETAS: { kind: "list", fallback: ["oauth-2025-04-20"] },
  IDENTITY_GATE_ENABLED: { kind: "boolean", fallback: true },
  IDENTITY_LITERAL: { kind: "string", fallback: "agent-sdk" },
  PACKAGE_VERSION: { kind: "string", fallback: "1.1.0" },
  REQUEST_TIMEOUT_SECONDS: { kind: "number", fallback: 600 },
  TIMEOUT_MIN_SECONDS: { kind: "number", fallback: 10 },
  WIRE_HEADER_ORDER_LOCKED: { kind: "boolean", fallback: true },
  CUSTOM_HEADERS: { kind: "optional" },
  LOG_LEVEL: { kind: "optional" },
  NONSTREAMING_TOKENS_PER_HOUR: { kind: "number", fallback: 128000 },
  STREAM_IDLE_TIMEOUT_SECONDS: { kind: "optional" },
  STREAM_IDLE_FLOOR_SECONDS: { kind: "number", fallback: 300 },
  STREAM_IDLE_DEFAULT_SECONDS: { kind: "number", fallback: 180 },
  STREAM_IDLE_MAX_SECONDS: { kind: "number", fallback: 1800 },
  STREAM_FIRST_BYTE_TIMEOUT_SECONDS: { kind: "optional" },
  BYTE_WATCHDOG_ENABLED: { kind: "boolean", fallback: true },
  STALL_WARNING_STEPS_SECONDS: { kind: "list", fallback: ["15", "30", "60", "120"] },
});

/** Grupa REQUEST: agent żądań wysyłany w nagłówku user-agent. */
const REQUEST = defineGroup("REQUEST", {
  AGENT: { kind: "string", fallback: "Danaco Code/1.1.0" },
});

/** Rozszerzenie grupy API_GATEWAY po stronie klienta: alias modeli i poświadczenie sesji. */
const GATEWAY_CLIENT = defineGroup("API_GATEWAY", {
  MODEL_ALIAS_CLIENT_PREFIX: { kind: "string", fallback: "danaco-" },
  MODEL_ALIAS_UPSTREAM_PREFIX: { kind: "string", fallback: "claude-" },
  UPSTREAM_TIMEOUT_SECONDS: { kind: "number", fallback: 600 },
  SESSION_CREDENTIAL: { kind: "optional" },
  SESSION_CREDENTIAL_PREFIX: { kind: "optional" },
  SESSION_CREDENTIAL_TTL_HOURS: { kind: "number", fallback: 24 },
  SESSION_REFRESH_TOKEN: { kind: "optional" },
  SESSION_TOKEN_ENDPOINT: { kind: "optional" },
  SESSION_REFRESH_TIMEOUT_SECONDS: { kind: "number", fallback: 10 },
  SESSION_REFRESH_MARGIN_SECONDS: { kind: "number", fallback: 300 },
});

/** Rozszerzenie grupy AUTH: dwie ścieżki logowania, deskryptor tokenu i magazyn poświadczeń. */
const AUTH_PATHS = defineGroup("AUTH", {
  API_KEY: { kind: "optional" },
  API_URL: { kind: "optional" },
  TOKEN: { kind: "optional" },
  TOKEN_FD: { kind: "optional" },
  CREDENTIALS_PATH: { kind: "optional" },
  REFRESH_MARGIN_SECONDS: { kind: "number", fallback: 300 },
});

/**
 * Grupa USER: dawna nazwa klucza dostępu konta Danaco (DANACO_USER_TOKEN), zachowana jako alias
 * zmiennej DANACO_ACCESS_KEY. Poświadczenie jest odrębne od poświadczeń dostawcy (grupa AUTH).
 */
const USER_AUTH = defineGroup("USER", {
  TOKEN: { kind: "optional" },
});

/**
 * Grupa ACCESS: klucz dostępu konta Danaco, którym Code CLI uwierzytelnia się wobec bramy zdalnej.
 * Zmienna DANACO_ACCESS_KEY przenosi klucz, a zmienna DANACO_ACCESS_KEY_FILE wskazuje plik z kluczem.
 */
const ACCESS_KEY = defineGroup("ACCESS", {
  KEY: { kind: "optional" },
  KEY_FILE: { kind: "optional" },
});

/** Grupa ACCOUNT: katalog konfiguracji konta, baza ścieżki magazynu poświadczeń. */
const ACCOUNT = defineGroup("ACCOUNT", {
  CONFIG_DIR: { kind: "optional" },
});

/** Grupa OAUTH: adresy, identyfikator klienta, zakresy i limity czasu. */
const OAUTH = defineGroup("OAUTH", {
  BASE_URL: { kind: "optional" },
  AUTHORIZE_URL: { kind: "optional" },
  TOKEN_URL: { kind: "optional" },
  REVOKE_URL: { kind: "optional" },
  REDIRECT_URL: { kind: "optional" },
  ALLOWED_HOSTS: { kind: "list", fallback: [] },
  CLIENT_ID: { kind: "optional" },
  SCOPES: { kind: "list", fallback: [] },
  TIMEOUT_SECONDS: { kind: "number", fallback: 30 },
  REVOKE_TIMEOUT_SECONDS: { kind: "number", fallback: 5 },
});

/**
 * Wszystkie ustawienia sektora po odczycie: potok API, ponowienia, limity czasu, monitor,
 * alias modeli, ścieżki logowania i OAuth. Wartości opcjonalne są `undefined`, gdy nieustawione.
 */
interface SectorKeys {
  apiVersion: string;
  apiBetas: string[];
  subscriptionBetas: string[];
  identityGateEnabled: boolean;
  identityLiteral: string;
  packageVersion: string;
  gatewayUrl: string;
  requestTimeoutSeconds: number;
  upstreamTimeoutSeconds: number;
  timeoutMinSeconds: number;
  headerOrderLocked: boolean;
  customHeaders: string | undefined;
  logLevel: string | undefined;
  nonstreamingTokensPerHour: number;
  streamIdleTimeoutSeconds: string | undefined;
  streamIdleFloorSeconds: number;
  streamIdleDefaultSeconds: number;
  streamIdleMaxSeconds: number;
  streamFirstByteTimeoutSeconds: string | undefined;
  byteWatchdogEnabled: boolean;
  stallWarningStepsSeconds: number[];
  requestAgent: string;
  maxRetries: number;
  streamRetries: number;
  backoffBaseSeconds: number;
  backoffCapSeconds: number;
  jitterMin: number;
  jitterMax: number;
  modelAliasClientPrefix: string;
  modelAliasUpstreamPrefix: string;
  sessionCredential: string | undefined;
  sessionCredentialPrefix: string | undefined;
  sessionCredentialTtlHours: number;
  sessionRefreshToken: string | undefined;
  sessionTokenEndpoint: string | undefined;
  sessionRefreshTimeoutSeconds: number;
  sessionRefreshMarginSeconds: number;
  apiKey: string | undefined;
  apiUrl: string | undefined;
  token: string | undefined;
  tokenFd: string | undefined;
  /** Klucz dostępu konta Danaco z DANACO_ACCESS_KEY; poświadczenie odrębne od poświadczeń dostawcy. */
  accessKey: string | undefined;
  /** Ścieżka pliku z kluczem dostępu konta Danaco (DANACO_ACCESS_KEY_FILE). */
  accessKeyFile: string | undefined;
  /** Dawna nazwa klucza dostępu (DANACO_USER_TOKEN), przyjmowana jako alias DANACO_ACCESS_KEY. */
  userToken: string | undefined;
  credentialsPath: string | undefined;
  accountConfigDir: string | undefined;
  refreshMarginSeconds: number;
  redactLogs: boolean;
  oauthBaseUrl: string | undefined;
  oauthAuthorizeUrl: string | undefined;
  oauthTokenUrl: string | undefined;
  oauthRevokeUrl: string | undefined;
  oauthRedirectUrl: string | undefined;
  oauthAllowedHosts: string[];
  oauthClientId: string | undefined;
  oauthScopes: string[];
  oauthTimeoutSeconds: number;
  oauthRevokeTimeoutSeconds: number;
}

/** Literał dla nazwy z konfiguracji; nieznana nazwa daje literał domyślny. */
function identityLiteralFor(name: string): string {
  const literals = new Map<string, string>([
    ["cli", IDENTITY_CLI],
    ["agent-sdk", IDENTITY_AGENT_SDK],
    ["cli-in-sdk", IDENTITY_CLI_IN_SDK],
  ]);
  return literals.get(name.trim().toLowerCase()) ?? IDENTITY_AGENT_SDK;
}

/**
 * Odczytuje ustawienia z przekazanego środowiska (zawsze wstrzykiwanego) przez wspólny
 * mechanizm grup; wartości nieustawione dostają wartości domyślne grup.
 */
function readSectorKeys(env: EnvSource): SectorKeys {
  const config = resolveConfig(env);
  const wire = readGroup(SDK_WIRE, env);
  const request = readGroup(REQUEST, env);
  const gateway = readGroup(GATEWAY_CLIENT, env);
  const auth = readGroup(AUTH_PATHS, env);
  const account = readGroup(ACCOUNT, env);
  const user = readGroup(USER_AUTH, env);
  const access = readGroup(ACCESS_KEY, env);
  const oauth = readGroup(OAUTH, env);
  return {
    apiVersion: config.apiVersion,
    apiBetas: wire.API_BETAS,
    subscriptionBetas: wire.SUBSCRIPTION_BETAS,
    identityGateEnabled: wire.IDENTITY_GATE_ENABLED,
    identityLiteral: identityLiteralFor(wire.IDENTITY_LITERAL),
    packageVersion: wire.PACKAGE_VERSION,
    gatewayUrl: config.gateway.url,
    requestTimeoutSeconds: wire.REQUEST_TIMEOUT_SECONDS,
    upstreamTimeoutSeconds: gateway.UPSTREAM_TIMEOUT_SECONDS,
    timeoutMinSeconds: wire.TIMEOUT_MIN_SECONDS,
    headerOrderLocked: wire.WIRE_HEADER_ORDER_LOCKED,
    customHeaders: wire.CUSTOM_HEADERS,
    logLevel: wire.LOG_LEVEL,
    nonstreamingTokensPerHour: wire.NONSTREAMING_TOKENS_PER_HOUR,
    streamIdleTimeoutSeconds: wire.STREAM_IDLE_TIMEOUT_SECONDS,
    streamIdleFloorSeconds: wire.STREAM_IDLE_FLOOR_SECONDS,
    streamIdleDefaultSeconds: wire.STREAM_IDLE_DEFAULT_SECONDS,
    streamIdleMaxSeconds: wire.STREAM_IDLE_MAX_SECONDS,
    streamFirstByteTimeoutSeconds: wire.STREAM_FIRST_BYTE_TIMEOUT_SECONDS,
    byteWatchdogEnabled: wire.BYTE_WATCHDOG_ENABLED,
    stallWarningStepsSeconds: wire.STALL_WARNING_STEPS_SECONDS.map(Number).filter((value) => Number.isFinite(value) && value > 0),
    requestAgent: request.AGENT,
    maxRetries: config.retry.maxRetries,
    streamRetries: config.retry.streamRetries,
    backoffBaseSeconds: config.retry.backoffBaseSeconds,
    backoffCapSeconds: config.retry.backoffCapSeconds,
    jitterMin: config.retry.jitterMin,
    jitterMax: config.retry.jitterMax,
    modelAliasClientPrefix: gateway.MODEL_ALIAS_CLIENT_PREFIX,
    modelAliasUpstreamPrefix: gateway.MODEL_ALIAS_UPSTREAM_PREFIX,
    sessionCredential: gateway.SESSION_CREDENTIAL,
    sessionCredentialPrefix: gateway.SESSION_CREDENTIAL_PREFIX,
    sessionCredentialTtlHours: gateway.SESSION_CREDENTIAL_TTL_HOURS,
    sessionRefreshToken: gateway.SESSION_REFRESH_TOKEN,
    sessionTokenEndpoint: gateway.SESSION_TOKEN_ENDPOINT,
    sessionRefreshTimeoutSeconds: gateway.SESSION_REFRESH_TIMEOUT_SECONDS,
    sessionRefreshMarginSeconds: gateway.SESSION_REFRESH_MARGIN_SECONDS,
    apiKey: auth.API_KEY,
    apiUrl: auth.API_URL,
    token: auth.TOKEN,
    tokenFd: auth.TOKEN_FD,
    accessKey: access.KEY?.trim() || undefined,
    accessKeyFile: access.KEY_FILE?.trim() || undefined,
    userToken: user.TOKEN?.trim() || undefined,
    credentialsPath: auth.CREDENTIALS_PATH,
    accountConfigDir: account.CONFIG_DIR,
    refreshMarginSeconds: auth.REFRESH_MARGIN_SECONDS,
    redactLogs: config.redactLogs,
    oauthBaseUrl: oauth.BASE_URL,
    oauthAuthorizeUrl: oauth.AUTHORIZE_URL,
    oauthTokenUrl: oauth.TOKEN_URL,
    oauthRevokeUrl: oauth.REVOKE_URL,
    oauthRedirectUrl: oauth.REDIRECT_URL,
    oauthAllowedHosts: oauth.ALLOWED_HOSTS,
    oauthClientId: oauth.CLIENT_ID,
    oauthScopes: oauth.SCOPES,
    oauthTimeoutSeconds: oauth.TIMEOUT_SECONDS,
    oauthRevokeTimeoutSeconds: oauth.REVOKE_TIMEOUT_SECONDS,
  };
}

/**
 * Zamienia przedrostek klienta w nazwie modelu na przedrostek dostawcy; nazwa bez przedrostka
 * klienta wraca bez zmian.
 */
function upstreamModel(model: string, keys: Pick<SectorKeys, "modelAliasClientPrefix" | "modelAliasUpstreamPrefix">): string {
  return model.startsWith(keys.modelAliasClientPrefix)
    ? keys.modelAliasUpstreamPrefix + model.slice(keys.modelAliasClientPrefix.length)
    : model;
}

export type { SectorKeys };
export { SDK_WIRE, REQUEST, GATEWAY_CLIENT, AUTH_PATHS, USER_AUTH, ACCESS_KEY, ACCOUNT, OAUTH, readSectorKeys, identityLiteralFor, upstreamModel };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
