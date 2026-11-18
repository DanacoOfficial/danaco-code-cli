// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł ustawień bramy wbudowanej w silnik. Odpowiada za definicję grupy zmiennych API_GATEWAY
// na wspólnym mechanizmie grup i za jeden typowany odczyt ustawień nagłówków, aliasu modeli,
// wykluczania kont i wyboru konta.

import { defineGroup, readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";

// --- Grupa zmiennych ---
/** Zmienne grupy API_GATEWAY używane przez funkcje bramy wbudowane w silnik. */
const GATEWAY = defineGroup("API_GATEWAY", {
  MODEL_ALIAS_ENABLED: { kind: "boolean", fallback: false },
  MODEL_ALIAS_CLIENT_PREFIX: { kind: "string", fallback: "danaco-" },
  MODEL_ALIAS_UPSTREAM_PREFIX: { kind: "string", fallback: "claude-" },
  STRIP_REQUEST_HEADER_PREFIXES: { kind: "list", fallback: ["x-danaco-"] },
  REQUEST_HEADERS_REMOVED: { kind: "list", fallback: ["x-service-name"] },
  RESPONSE_HEADERS_ALLOWED: {
    kind: "list",
    fallback: [
      "content-type",
      "content-encoding",
      "cache-control",
      "date",
      "retry-after",
      "request-id",
      "x-request-id",
      "x-should-retry",
      "anthropic-ratelimit-unified-*",
    ],
  },
  REQUEST_USER_AGENT: { kind: "string", fallback: "" },
  EXCLUDING_STATUS_CODES: { kind: "list", fallback: ["401", "403", "429"] },
  REPLACE_STATUS_CODES: { kind: "list", fallback: ["401", "403"] },
  UNKNOWN_RESET_INITIAL_SECONDS: { kind: "number", fallback: 60 },
  UNKNOWN_RESET_MAX_SECONDS: { kind: "number", fallback: 3600 },
  EXCLUSION_MAX_SECONDS: { kind: "number", fallback: 3024000 },
  ROTATION_MAX_SECONDS: { kind: "number", fallback: 120 },
  BALANCE_POLICY: { kind: "string", fallback: "even-utilization" },
  BALANCE_INFLIGHT_WEIGHT: { kind: "number", fallback: 0.01 },
  MAIN_SESSION_RESERVE_THRESHOLD: { kind: "number", fallback: 0.9 },
  MAIN_SESSION_RESERVE_MAX_SHARE: { kind: "number", fallback: 0.5 },
  MAIN_SESSION_IDLE_SECONDS: { kind: "number", fallback: 3600 },
  CLIENT_REQUESTS_PER_MINUTE: { kind: "number", fallback: 6000 },
  CLIENT_CONCURRENT_REQUESTS: { kind: "number", fallback: 1000 },
  CLIENT_QUEUE_MAX: { kind: "number", fallback: 1000 },
  CLIENT_QUEUE_TIMEOUT_SECONDS: { kind: "number", fallback: 30 },
  GATEWAY_CONCURRENT_REQUESTS: { kind: "number", fallback: 4000 },
});

// --- Ustawienia po odczycie ---
/** Ustawienia bramy wbudowanej po odczycie ze środowiska, z wartościami domyślnymi rejestru. */
interface GatewayKeys {
  modelAliasEnabled: boolean;
  modelAliasClientPrefix: string;
  modelAliasUpstreamPrefix: string;
  stripRequestHeaderPrefixes: string[];
  requestHeadersRemoved: string[];
  responseHeadersAllowed: string[];
  requestUserAgent: string;
  excludingStatusCodes: number[];
  replaceStatusCodes: number[];
  unknownResetInitialSeconds: number;
  unknownResetMaxSeconds: number;
  exclusionMaxSeconds: number;
  rotationMaxSeconds: number;
  balancePolicy: string;
  balanceInflightWeight: number;
  mainSessionReserveThreshold: number;
  mainSessionReserveMaxShare: number;
  mainSessionIdleSeconds: number;
  clientRequestsPerMinute: number;
  clientConcurrentRequests: number;
  clientQueueMax: number;
  clientQueueTimeoutSeconds: number;
  gatewayConcurrentRequests: number;
}

/** Zamienia listę tekstów na liczby całkowite, pomijając wartości niepoprawne. */
function toCodes(values: string[]): number[] {
  return values.map(Number).filter((value) => Number.isInteger(value));
}

// --- Odczyt ustawień ---
/** Odczytuje ustawienia bramy z przekazanego środowiska przez wspólny mechanizm grup. */
function readGatewayKeys(env: EnvSource): GatewayKeys {
  const values = readGroup(GATEWAY, env);
  return {
    modelAliasEnabled: values.MODEL_ALIAS_ENABLED,
    modelAliasClientPrefix: values.MODEL_ALIAS_CLIENT_PREFIX,
    modelAliasUpstreamPrefix: values.MODEL_ALIAS_UPSTREAM_PREFIX,
    stripRequestHeaderPrefixes: values.STRIP_REQUEST_HEADER_PREFIXES,
    requestHeadersRemoved: values.REQUEST_HEADERS_REMOVED,
    responseHeadersAllowed: values.RESPONSE_HEADERS_ALLOWED,
    requestUserAgent: values.REQUEST_USER_AGENT,
    excludingStatusCodes: toCodes(values.EXCLUDING_STATUS_CODES),
    replaceStatusCodes: toCodes(values.REPLACE_STATUS_CODES),
    unknownResetInitialSeconds: values.UNKNOWN_RESET_INITIAL_SECONDS,
    unknownResetMaxSeconds: values.UNKNOWN_RESET_MAX_SECONDS,
    exclusionMaxSeconds: values.EXCLUSION_MAX_SECONDS,
    rotationMaxSeconds: values.ROTATION_MAX_SECONDS,
    balancePolicy: values.BALANCE_POLICY,
    balanceInflightWeight: values.BALANCE_INFLIGHT_WEIGHT,
    mainSessionReserveThreshold: values.MAIN_SESSION_RESERVE_THRESHOLD,
    mainSessionReserveMaxShare: values.MAIN_SESSION_RESERVE_MAX_SHARE,
    mainSessionIdleSeconds: values.MAIN_SESSION_IDLE_SECONDS,
    clientRequestsPerMinute: values.CLIENT_REQUESTS_PER_MINUTE,
    clientConcurrentRequests: values.CLIENT_CONCURRENT_REQUESTS,
    clientQueueMax: values.CLIENT_QUEUE_MAX,
    clientQueueTimeoutSeconds: values.CLIENT_QUEUE_TIMEOUT_SECONDS,
    gatewayConcurrentRequests: values.GATEWAY_CONCURRENT_REQUESTS,
  };
}

export { GATEWAY, readGatewayKeys };
export type { GatewayKeys };
