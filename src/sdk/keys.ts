// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł kluczy sektora SDK i auth. Odpowiada za definicje grup zmiennych tego sektora (SDK, REQUEST,
// API_GATEWAY, AUTH, ACCOUNT, OAUTH) na wspólnym mechanizmie grup oraz za jeden typowany odczyt wszystkich
// ustawień potoku i uwierzytelniania wraz z tłumaczeniem aliasu modelu na nazwę dostawcy.

import { defineGroup, readGroup, resolveConfig } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";

// --- Grupy zmiennych sektora: rozszerzenia SDK, agent żądań, klient bramy, ścieżki logowania, konto, OAuth ---
const SDK_WIRE = defineGroup("SDK", {
  API_BETAS: { kind: "list", fallback: [] },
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

const REQUEST = defineGroup("REQUEST", {
  AGENT: { kind: "string", fallback: "Danaco Code/1.1.0" },
});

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

const AUTH_PATHS = defineGroup("AUTH", {
  API_KEY: { kind: "optional" },
  API_URL: { kind: "optional" },
  TOKEN: { kind: "optional" },
  TOKEN_FD: { kind: "optional" },
  CREDENTIALS_PATH: { kind: "optional" },
  REFRESH_MARGIN_SECONDS: { kind: "number", fallback: 300 },
});

const ACCOUNT = defineGroup("ACCOUNT", {
  CONFIG_DIR: { kind: "optional" },
});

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

// --- Pełny zestaw ustawień sektora po odczycie ---
interface SectorKeys {
  apiVersion: string;
  apiBetas: string[];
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

// --- Odczyt ustawień ze środowiska z wartościami domyślnymi ---
function readSectorKeys(env: EnvSource): SectorKeys {
  const config = resolveConfig(env);
  const wire = readGroup(SDK_WIRE, env);
  const request = readGroup(REQUEST, env);
  const gateway = readGroup(GATEWAY_CLIENT, env);
  const auth = readGroup(AUTH_PATHS, env);
  const account = readGroup(ACCOUNT, env);
  const oauth = readGroup(OAUTH, env);
  return {
    apiVersion: config.apiVersion,
    apiBetas: wire.API_BETAS,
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

// --- Tłumaczenie aliasu modelu klienta na nazwę po stronie dostawcy ---
function upstreamModel(model: string, keys: Pick<SectorKeys, "modelAliasClientPrefix" | "modelAliasUpstreamPrefix">): string {
  return model.startsWith(keys.modelAliasClientPrefix)
    ? keys.modelAliasUpstreamPrefix + model.slice(keys.modelAliasClientPrefix.length)
    : model;
}

export type { SectorKeys };
export { SDK_WIRE, REQUEST, GATEWAY_CLIENT, AUTH_PATHS, ACCOUNT, OAUTH, readSectorKeys, upstreamModel };
