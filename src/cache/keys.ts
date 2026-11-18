// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł kluczy sektora cache. Odpowiada za deklarację zmiennych grupy CACHE
// (mnożniki kosztu, polityka, stabilność segmentów, estymator, hash) i ich odczyt
// razem z bazową grupą CACHE z konfiguracji w jeden typowany obiekt.

import { CACHE, defineGroup, readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";

// --- Typy wartości wyliczeniowych i grupa zmiennych sektora ---
/** Czas życia znacznika cache: pięć minut albo godzina, zgodnie z kontraktem upstreamu. */
type Ttl = "5m" | "1h";
/**
 * Tryb polityki allocatora: oszczędny (mniej znaczników), zbalansowany, agresywny (pełny limit).
 */
type PolicyMode = "economical" | "balanced" | "aggressive";
/** Algorytm hasha prefiksu dostępny w Bun bez dodatkowych zależności. */
type HashName = "sha256" | "blake2b256";

/**
 * Grupa zmiennych sektora cache rozszerzająca bazową grupę CACHE z konfiguracji: mnożniki kosztu,
 * polityka, stabilność segmentów, estymator, hash, polityka TTL, księga i detektor pokrycia.
 */
const CACHE_POLICY = defineGroup("CACHE", {
  READ_MULTIPLIER: { kind: "number", fallback: 0.1 },
  WRITE_5M_MULTIPLIER: { kind: "number", fallback: 1.25 },
  WRITE_1H_MULTIPLIER: { kind: "number", fallback: 2 },
  POLICY: { kind: "string", fallback: "balanced" },
  T1_MIN_AGE_TURNS: { kind: "number", fallback: 3 },
  FORECAST_ALPHA: { kind: "number", fallback: 0.3 },
  STABILITY_WINDOW: { kind: "number", fallback: 20 },
  STABILITY_T0: { kind: "number", fallback: 0.95 },
  STABILITY_T1: { kind: "number", fallback: 0.8 },
  STABILITY_T2: { kind: "number", fallback: 0.4 },
  LEDGER_RETENTION: { kind: "number", fallback: 1000 },
  ESTIMATOR_CHARS_PER_TOKEN: { kind: "number", fallback: 3.6 },
  PANEL_REFRESH_MS: { kind: "number", fallback: 500 },
  EXPLAIN: { kind: "boolean", fallback: true },
  HASH: { kind: "string", fallback: "sha256" },
  TTL_FORCE_5M: { kind: "boolean", fallback: false },
  TTL_MAIN: { kind: "optional" },
  TTL_SUBAGENT: { kind: "optional" },
  TTL_MESSAGES: { kind: "optional" },
  ENABLE_1H: { kind: "boolean", fallback: false },
  ONE_HOUR_SOURCES: { kind: "list", fallback: ["repl_main_thread*", "sdk", "auto_mode", "memdir_relevance"] },
  WHITESPACE_UNSTAMPABLE: { kind: "boolean", fallback: true },
  TAIL_OVERSIZED_TOKENS: { kind: "number", fallback: 256 },
  BOUNDARY_MARKER: { kind: "string", fallback: "__SYSTEM_PROMPT_DYNAMIC_BOUNDARY__" },
  BILLING_HEADER_PREFIX: { kind: "string", fallback: "x-anthropic-billing-header:" },
  TTL_SHORT_MS: { kind: "number", fallback: 300000 },
  TTL_LONG_MS: { kind: "number", fallback: 3600000 },
  LEDGER_LANE_ENTRIES: { kind: "number", fallback: 200 },
  LEDGER_HIT_RATIO: { kind: "number", fallback: 0.95 },
  LEDGER_MISS_MIN_TOKENS: { kind: "number", fallback: 2000 },
  COVERAGE_MIN_INPUT_TOKENS: { kind: "number", fallback: 20000 },
  COVERAGE_MIN_CACHE_RATIO: { kind: "number", fallback: 0.1 },
  COVERAGE_FIRE_AFTER: { kind: "number", fallback: 3 },
  API_SYSTEM_MIN_INPUT_TOKENS: { kind: "number", fallback: 1024 },
  HASH_LONG_TEXT_CHARS: { kind: "number", fallback: 65536 },
  HASH_SAMPLE_CHARS: { kind: "number", fallback: 4096 },
  DISABLED_MODEL_FAMILIES: { kind: "list", fallback: [] },
  SIMULATE_PROXY: { kind: "boolean", fallback: false },
});

// --- Typowany zestaw kluczy sektora ---
/**
 * Typowany zestaw wszystkich kluczy sektora cache po odczycie z konfiguracji; brak stałych w
 * logice.
 */
interface CacheKeys {
  maxBreakpoints: number;
  ttlShort: Ttl;
  ttlLong: Ttl;
  segments: string[];
  readMultiplier: number;
  write5mMultiplier: number;
  write1hMultiplier: number;
  policy: PolicyMode;
  t1MinAgeTurns: number;
  forecastAlpha: number;
  stabilityWindow: number;
  stability: { T0: number; T1: number; T2: number };
  ledgerRetention: number;
  charsPerToken: number;
  panelRefreshMs: number;
  explain: boolean;
  hash: HashName;
  ttlForce5m: boolean;
  ttlMain: Ttl | undefined;
  ttlSubagent: Ttl | undefined;
  ttlMessages: Ttl | undefined;
  enable1h: boolean;
  oneHourSources: string[];
  whitespaceUnstampable: boolean;
  tailOversizedTokens: number;
  boundaryMarker: string;
  billingHeaderPrefix: string;
  ttlMs: { "5m": number; "1h": number };
  ledgerLaneEntries: number;
  ledgerHitRatio: number;
  ledgerMissMinTokens: number;
  coverageMinInputTokens: number;
  coverageMinCacheRatio: number;
  coverageFireAfter: number;
  apiSystemMinInputTokens: number;
  hashLongTextChars: number;
  hashSampleChars: number;
  disabledModelFamilies: string[];
  simulateProxy: boolean;
}

// --- Walidacja wartości wyliczeniowych z domyślnymi ---
/** Waliduje wartość TTL z konfiguracji; wartość spoza zbioru 5m/1h wraca do podanej domyślnej. */
function asTtl(value: string, fallback: Ttl): Ttl {
  return value === "5m" || value === "1h" ? value : fallback;
}

/** Waliduje tryb polityki; nieznana wartość oznacza tryb zbalansowany. */
function asPolicy(value: string): PolicyMode {
  return value === "economical" || value === "aggressive" ? value : "balanced";
}

/** Waliduje opcjonalny TTL; brak albo wartość nieznana daje undefined, czyli brak nadpisania. */
function asOptionalTtl(value: string | undefined): Ttl | undefined {
  return value === "5m" || value === "1h" ? value : undefined;
}

/** Waliduje nazwę hasha; nieznana wartość oznacza sha256. */
function asHash(value: string): HashName {
  return value === "blake2b256" ? "blake2b256" : "sha256";
}

// --- Odczyt obu grup i złożenie kluczy ---
/**
 * Czyta bazową grupę CACHE i grupę polityki z podanego środowiska i składa je w jeden obiekt
 * kluczy.
 */
function resolveCacheKeys(env: EnvSource = process.env): CacheKeys {
  const base = readGroup(CACHE, env);
  const policy = readGroup(CACHE_POLICY, env);
  return {
    maxBreakpoints: base.MAX_BREAKPOINTS,
    ttlShort: asTtl(base.TTL_SHORT, "5m"),
    ttlLong: asTtl(base.TTL_LONG, "1h"),
    segments: base.SEGMENTS,
    readMultiplier: policy.READ_MULTIPLIER,
    write5mMultiplier: policy.WRITE_5M_MULTIPLIER,
    write1hMultiplier: policy.WRITE_1H_MULTIPLIER,
    policy: asPolicy(policy.POLICY),
    t1MinAgeTurns: policy.T1_MIN_AGE_TURNS,
    forecastAlpha: policy.FORECAST_ALPHA,
    stabilityWindow: policy.STABILITY_WINDOW,
    stability: { T0: policy.STABILITY_T0, T1: policy.STABILITY_T1, T2: policy.STABILITY_T2 },
    ledgerRetention: policy.LEDGER_RETENTION,
    charsPerToken: policy.ESTIMATOR_CHARS_PER_TOKEN,
    panelRefreshMs: policy.PANEL_REFRESH_MS,
    explain: policy.EXPLAIN,
    hash: asHash(policy.HASH),
    ttlForce5m: policy.TTL_FORCE_5M,
    ttlMain: asOptionalTtl(policy.TTL_MAIN),
    ttlSubagent: asOptionalTtl(policy.TTL_SUBAGENT),
    ttlMessages: asOptionalTtl(policy.TTL_MESSAGES),
    enable1h: policy.ENABLE_1H,
    oneHourSources: policy.ONE_HOUR_SOURCES,
    whitespaceUnstampable: policy.WHITESPACE_UNSTAMPABLE,
    tailOversizedTokens: policy.TAIL_OVERSIZED_TOKENS,
    boundaryMarker: policy.BOUNDARY_MARKER,
    billingHeaderPrefix: policy.BILLING_HEADER_PREFIX,
    ttlMs: { "5m": policy.TTL_SHORT_MS, "1h": policy.TTL_LONG_MS },
    ledgerLaneEntries: policy.LEDGER_LANE_ENTRIES,
    ledgerHitRatio: policy.LEDGER_HIT_RATIO,
    ledgerMissMinTokens: policy.LEDGER_MISS_MIN_TOKENS,
    coverageMinInputTokens: policy.COVERAGE_MIN_INPUT_TOKENS,
    coverageMinCacheRatio: policy.COVERAGE_MIN_CACHE_RATIO,
    coverageFireAfter: policy.COVERAGE_FIRE_AFTER,
    apiSystemMinInputTokens: policy.API_SYSTEM_MIN_INPUT_TOKENS,
    hashLongTextChars: policy.HASH_LONG_TEXT_CHARS,
    hashSampleChars: policy.HASH_SAMPLE_CHARS,
    disabledModelFamilies: policy.DISABLED_MODEL_FAMILIES,
    simulateProxy: policy.SIMULATE_PROXY,
  };
}

export { CACHE_POLICY, resolveCacheKeys };
export type { CacheKeys, HashName, PolicyMode, Ttl };
