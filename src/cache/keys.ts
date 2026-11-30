// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: keys (sektor cache Danaco Code).
// Odpowiedzialność: moduł definiuje grupę zmiennych konfiguracji sektora buforowania oraz
//   rozwiązuje je, razem z bazową grupą konfiguracji, w jeden znormalizowany obiekt ustawień;
//   udostępnia także nazwy zmiennych dziedziczonych przez proces agenta w tle.
// Zależności: funkcje oraz typ źródła zmiennych z modułu konfiguracji Code CLI.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { CACHE, defineGroup, groupNames, memberName, readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";

/** Czas życia znacznika bufora: krótki `5m` albo długi `1h`. */
type Ttl = "5m" | "1h";

/** Tryb polityki buforowania decydujący o liczbie znaczników: oszczędny, zbalansowany albo agresywny. */
type PolicyMode = "economical" | "balanced" | "aggressive";

/** Nazwa algorytmu skrótu stosowanego do bloków: `sha256` albo `blake2b256`. */
type HashName = "sha256" | "blake2b256";

/**
 * Grupa kluczy konfiguracji `DANACO_CACHE_*` polityki pamięci podręcznej promptów: mnożniki
 * kosztu odczytu i zapisu, nazwa polityki, minimalny wiek bloku, współczynnik prognozy
 * oraz progi stabilności segmentów.
 */
const CACHE_POLICY = defineGroup("CACHE", {
  READ_MULTIPLIER: { kind: "number", fallback: 0.1 },
  WRITE_5M_MULTIPLIER: { kind: "number", fallback: 1.25 },
  WRITE_1H_MULTIPLIER: { kind: "number", fallback: 2 },
  POLICY: { kind: "string", fallback: "balanced" },
  T1_MIN_AGE_TURNS: { kind: "number", fallback: 3 },
  FORECAST_ALPHA: { kind: "number", fallback: 0.3 },
  STABILITY_T0: { kind: "number", fallback: 0.95 },
  STABILITY_T1: { kind: "number", fallback: 0.8 },
  STABILITY_T2: { kind: "number", fallback: 0.4 },
  ESTIMATOR_CHARS_PER_TOKEN: { kind: "number", fallback: 3.6 },
  EXPLAIN: { kind: "boolean", fallback: true },
  HASH: { kind: "string", fallback: "sha256" },
  TTL_FORCE_5M: { kind: "boolean", fallback: false },
  TTL_MAIN: { kind: "optional" },
  TTL_SUBAGENT: { kind: "optional" },
  TTL_MESSAGES: { kind: "optional" },
  AGENT_TTL: { kind: "optional" },
  QUERY_SOURCE: { kind: "optional" },
  SUBAGENT_EVICT: { kind: "boolean", fallback: false },
  FORK_PIN: { kind: "boolean", fallback: false },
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
  PROTECT_LEADING_BLOCKS: { kind: "number", fallback: 1 },
});

/**
 * Znormalizowana konfiguracja sektora buforowania. Obiekt gromadzi w jednej strukturze ustawienia
 * limitów znaczników, czasów życia, mnożników kosztu, progi stabilności segmentów, parametry
 * estymatora i prognozy, nadpisania czasu życia dla poszczególnych źródeł oraz progi mechanizmów
 * raportowania, co pozwala pozostałym modułom sektora posługiwać się jednym źródłem ustawień.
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
  stability: { T0: number; T1: number; T2: number };
  charsPerToken: number;
  explain: boolean;
  hash: HashName;
  ttlForce5m: boolean;
  ttlMain: Ttl | undefined;
  ttlSubagent: Ttl | undefined;
  ttlMessages: "5m" | undefined;
  agentTtl: Ttl | undefined;
  querySource: string | undefined;
  subagentEvict: boolean;
  /** Przypięcie punktu rozwidlenia w żądaniach wątku; domyślnie wyłączone. */
  forkPin: boolean;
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
  /** Liczba początkowych bloków (literał tożsamości), na których znacznik nie jest umieszczany. */
  protectLeadingBlocks: number;
}

/** Wartość TTL spoza zbioru 5m i 1h jest zastępowana wartością domyślną. */
function asTtl(value: string, fallback: Ttl): Ttl {
  return value === "5m" || value === "1h" ? value : fallback;
}

/** Nieznany tryb polityki oznacza tryb zbalansowany. */
function asPolicy(value: string): PolicyMode {
  return value === "economical" || value === "aggressive" ? value : "balanced";
}

/** Brak lub nieznana wartość daje undefined, czyli brak nadpisania. */
function asOptionalTtl(value: string | undefined): Ttl | undefined {
  return value === "5m" || value === "1h" ? value : undefined;
}

/** Nieznana nazwa hasha oznacza sha256. */
function asHash(value: string): HashName {
  return value === "blake2b256" ? "blake2b256" : "sha256";
}

/**
 * Rozwiązuje konfigurację sektora buforowania ze źródła zmiennych, łącząc bazową grupę
 * konfiguracji z grupą polityki w jeden znormalizowany obiekt ustawień o wartościach sprowadzonych
 * do dopuszczalnych zakresów.
 *
 * @param env Źródło zmiennych, z którego odczytywane są wartości konfiguracji.
 * @returns Znormalizowana konfiguracja sektora buforowania.
 */
function resolveCacheKeys(env: EnvSource): CacheKeys {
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
    stability: { T0: policy.STABILITY_T0, T1: policy.STABILITY_T1, T2: policy.STABILITY_T2 },
    charsPerToken: policy.ESTIMATOR_CHARS_PER_TOKEN,
    explain: policy.EXPLAIN,
    hash: asHash(policy.HASH),
    ttlForce5m: policy.TTL_FORCE_5M,
    ttlMain: asOptionalTtl(policy.TTL_MAIN),
    ttlSubagent: asOptionalTtl(policy.TTL_SUBAGENT),
    ttlMessages: policy.TTL_MESSAGES === "5m" ? "5m" : undefined,
    agentTtl: asOptionalTtl(policy.AGENT_TTL),
    querySource: policy.QUERY_SOURCE,
    subagentEvict: policy.SUBAGENT_EVICT,
    forkPin: policy.FORK_PIN,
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
    protectLeadingBlocks: Math.max(0, Math.floor(policy.PROTECT_LEADING_BLOCKS)),
  };
}

/** Zmienna z TTL definicji agenta, ustawiana procesowi agenta w tle przy starcie. */
const AGENT_TTL_VARIABLE = memberName("CACHE", "AGENT_TTL");

/** Zmienne cache dziedziczone przez proces agenta w tle; źródło zapytania wyznacza sam proces. */
function inheritedCacheVariables(): string[] {
  const own = memberName("CACHE", "QUERY_SOURCE");
  return groupNames(CACHE_POLICY).filter((name) => name !== own);
}

export { AGENT_TTL_VARIABLE, CACHE_POLICY, inheritedCacheVariables, resolveCacheKeys };
export type { CacheKeys, HashName, PolicyMode, Ttl };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
