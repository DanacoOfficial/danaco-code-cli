// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: gateway/local/keys (sektor bramy Danaco Code).
// Odpowiedzialność: moduł definiuje grupę zmiennych konfiguracyjnych `API_GATEWAY` oraz odczytuje
//   jej wartości, dostarczając spójny zestaw ustawień sterujących przetwarzaniem nagłówków,
//   aliasowaniem nazw modeli, regułami wykluczania kont oraz zasadami wyboru konta.
// Zależności: procedury `defineGroup` oraz `readGroup` z sektora konfiguracji wraz z typem
//   `EnvSource` opisującym źródło zmiennych środowiskowych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { defineGroup, readGroup } from "../../config/index.ts";
import type { EnvSource } from "../../config/index.ts";

/** Zmienne grupy API_GATEWAY używane przez funkcje bramy wbudowane w Code CLI. */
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

/**
 * Przekształca listę tekstowych reprezentacji kodów stanu na listę liczb całkowitych, pomijając
 * pozycje, które nie reprezentują liczby całkowitej.
 *
 * @param values Lista tekstowych reprezentacji kodów stanu.
 * @returns Lista kodów stanu jako liczby całkowite, bez pozycji niepoprawnych.
 */
function toCodes(values: string[]): number[] {
  return values.map(Number).filter((value) => Number.isInteger(value));
}

/**
 * Odczytuje grupę zmiennych `API_GATEWAY` z przekazanego źródła i zwraca znormalizowany zestaw
 * ustawień bramy. Listy kodów stanu są konwertowane na liczby całkowite, a pozostałe wartości
 * przyjmowane są wprost z rejestru wraz z wartościami domyślnymi.
 *
 * @param env Źródło zmiennych środowiskowych, z którego odczytywana jest grupa `API_GATEWAY`.
 * @returns Znormalizowany zestaw ustawień bramy opisany typem `GatewayKeys`.
 */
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
