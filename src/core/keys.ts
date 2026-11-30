// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: core/keys.
// Odpowiedzialność: Grupy zmiennych środowiska `DANACO_*` rdzenia sesji oraz ich rozwiązanie do typowanej konfiguracji
//   `CoreConfig` z wartościami domyślnymi.
// Zależności: moduły config/index.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.

import { defineGroup, readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";

/** Grupa zmiennych szyny zdarzeń: ścieżka i rodzaj dziennika oraz sposób obsługi przeciążenia. */
const EVENTBUS = defineGroup("EVENTBUS", {
  JOURNAL_PATH: { kind: "string", fallback: "" },
  JOURNAL_BACKEND: { kind: "string", fallback: "jsonl" },
  BACKPRESSURE: { kind: "string", fallback: "drop-oldest" },
  QUEUE_MAX: { kind: "number", fallback: 10000 },
});

/** Grupa zmiennych zegara rdzenia: tryb czasu rzeczywistego albo wirtualnego. */
const CLOCK = defineGroup("CLOCK", {
  MODE: { kind: "string", fallback: "wall" },
});

/** Grupa zmiennych migawek stanu: częstotliwość tworzenia i tryb przyrostowy. */
const SNAPSHOT = defineGroup("SNAPSHOT", {
  EVERY_N_TURNS: { kind: "number", fallback: 10 },
  INCREMENTAL: { kind: "boolean", fallback: true },
});

/** Grupa zmiennych magazynu treści: ścieżka magazynu i algorytm skrótu. */
const CONTENT = defineGroup("CONTENT", {
  STORE_PATH: { kind: "string", fallback: "" },
  HASH: { kind: "string", fallback: "sha256" },
});

/** Grupa zmiennych kosztów: budżet w dolarach amerykańskich i próg ostrzeżenia. */
const COST = defineGroup("COST", {
  BUDGET_USD: { kind: "number", fallback: 0 },
  WARN_RATIO: { kind: "number", fallback: 0.8 },
});

/** Odstęp odświeżania cennika jest w sekundach. */
const MODEL = defineGroup("MODEL", {
  CATALOG_PATH: { kind: "string", fallback: "" },
  PRICING_REFRESH_S: { kind: "number", fallback: 3600 },
  CACHE_DISABLED_FAMILIES: { kind: "list", fallback: [] },
  CACHE_DISABLED_MODELS: { kind: "list", fallback: [] },
  UNKNOWN_WINDOW_TOKENS: { kind: "number", fallback: 1000000 },
  STANDARD_WINDOW_TOKENS: { kind: "number", fallback: 200000 },
  OUTPUT_DEFAULT_TOKENS: { kind: "number", fallback: 32000 },
  OUTPUT_UPPER_TOKENS: { kind: "number", fallback: 128000 },
  OUTPUT_FLOOR_TOKENS: { kind: "number", fallback: 4096 },
  LEGACY_SMALL_OUTPUT_MODELS: { kind: "list", fallback: ["claude-3-opus", "claude-3-haiku"] },
  LEGACY_SMALL_OUTPUT_TOKENS: { kind: "number", fallback: 4096 },
  LEGACY_MEDIUM_OUTPUT_MODELS: { kind: "list", fallback: ["claude-3-sonnet"] },
  LEGACY_MEDIUM_OUTPUT_TOKENS: { kind: "number", fallback: 8192 },
});

/** Grupa zmiennych kontekstu rozmowy: limit przypięć oraz progi automatycznego zagęszczania. */
const CONTEXT = defineGroup("CONTEXT", {
  PIN_MAX: { kind: "number", fallback: 64 },
  AUTO_COMPACT_WINDOW: { kind: "optional" },
  AUTO_COMPACT_PCT: { kind: "optional" },
  AUTO_COMPACT_ENABLED: { kind: "boolean", fallback: true },
  WINDOW_MIN_TOKENS: { kind: "number", fallback: 100000 },
  WINDOW_MAX_TOKENS: { kind: "number", fallback: 1000000 },
  OUTPUT_RESERVE_TOKENS: { kind: "number", fallback: 20000 },
  COMPACT_HEADROOM_TOKENS: { kind: "number", fallback: 13000 },
  WARN_GAP_TOKENS: { kind: "number", fallback: 20000 },
  BLOCKED_GAP_TOKENS: { kind: "number", fallback: 3000 },
  PRECOMPUTE_BUFFER_FRACTION: { kind: "number", fallback: 0.2 },
  THRASH_TURNS: { kind: "number", fallback: 3 },
  THRASH_TRIPS: { kind: "number", fallback: 3 },
  MICROCOMPACT_KEEP_RECENT: { kind: "number", fallback: 5 },
  MICROCOMPACT_MIN_SAVED_TOKENS: { kind: "number", fallback: 20000 },
  MICROCOMPACT_IMAGE_TOKENS: { kind: "number", fallback: 2000 },
  BLOCKING_LIMIT_OVERRIDE: { kind: "optional" },
  DISABLE_1M_CONTEXT: { kind: "boolean", fallback: false },
  DISABLE_UNKNOWN_MODEL_WINDOW_ENFORCEMENT: { kind: "boolean", fallback: false },
  STANDARD_WINDOW_TOKENS: { kind: "number", fallback: 200000 },
  DISABLED_1M_WINDOW_TOKENS: { kind: "number", fallback: 200000 },
  LONG_WINDOW_TOKENS: { kind: "number", fallback: 1000000 },
  BARE_THOUSANDS_MIN: { kind: "number", fallback: 100 },
  BARE_THOUSANDS_MAX: { kind: "number", fallback: 1000 },
  WINDOW_ENV_PREVIEW_CHARS: { kind: "number", fallback: 32 },
  PRECOMPUTE_ARM_TOKENS: { kind: "optional" },
  COMPACT_ENABLED: { kind: "boolean", fallback: true },
  COMPACT_PTL_RETRIES: { kind: "number", fallback: 3 },
  COMPACT_FAILURE_LIMIT: { kind: "number", fallback: 3 },
  COMPACT_RESTORE_FILES: { kind: "number", fallback: 5 },
  COMPACT_RESTORE_FILE_TOKENS: { kind: "number", fallback: 5000 },
  COMPACT_RESTORE_TOTAL_TOKENS: { kind: "number", fallback: 50000 },
});

/** Grupa zmiennych historii rozmowy: liczba przechowywanych tur. */
const HISTORY = defineGroup("HISTORY", {
  RETENTION_TURNS: { kind: "number", fallback: 0 },
});

/** Grupa zmiennych rejestratora zdarzeń: liczba przechowywanych zdarzeń. */
const RECORDER = defineGroup("RECORDER", {
  RETENTION: { kind: "number", fallback: 100000 },
});

/** Grupa zmiennych rdzenia sesji: limit czasu sagi oraz okres sondy stanu. */
const CORE = defineGroup("CORE", {
  SAGA_TIMEOUT_MS: { kind: "number", fallback: 30000 },
  HEALTH_PROBE_MS: { kind: "number", fallback: 5000 },
});

/** Zestaw wszystkich grup zmiennych rdzenia sesji. */
const CORE_GROUPS = [EVENTBUS, CLOCK, SNAPSHOT, CONTENT, COST, MODEL, CONTEXT, HISTORY, RECORDER, CORE] as const;

/** Rodzaj magazynu dziennika zdarzeń: plik wierszy JSON albo pamięć. */
type JournalBackend = "jsonl" | "memory";
/**
 * Strategia obsługi przeciążenia szyny zdarzeń: odrzucenie najstarszych, blokowanie albo
 * próbkowanie.
 */
type Backpressure = "drop-oldest" | "block" | "sample";
/** Tryb zegara rdzenia: czas rzeczywisty albo wirtualny. */
type ClockMode = "wall" | "virtual";
/** Algorytm skrótu treści w magazynie: `sha256` albo `blake3`. */
type ContentHash = "sha256" | "blake3";

/** Rozwiązana konfiguracja rdzenia sesji zebrana ze wszystkich grup zmiennych. */
interface CoreConfig {
  journalPath: string;
  journalBackend: JournalBackend;
  backpressure: Backpressure;
  queueMax: number;
  clockMode: ClockMode;
  snapshotEveryTurns: number;
  snapshotIncremental: boolean;
  contentStorePath: string;
  contentHash: ContentHash;
  costBudgetUsd: number;
  costWarnRatio: number;
  modelCatalogPath: string;
  modelPricingRefreshS: number;
  modelCacheDisabledFamilies: string[];
  modelCacheDisabledModels: string[];
  modelUnknownWindowTokens: number;
  modelStandardWindowTokens: number;
  modelOutputDefaultTokens: number;
  modelOutputUpperTokens: number;
  modelOutputFloorTokens: number;
  modelLegacySmallOutputModels: string[];
  modelLegacySmallOutputTokens: number;
  modelLegacyMediumOutputModels: string[];
  modelLegacyMediumOutputTokens: number;
  contextPinMax: number;
  autoCompactWindow: string | undefined;
  autoCompactPct: string | undefined;
  autoCompactEnabled: boolean;
  windowMinTokens: number;
  windowMaxTokens: number;
  outputReserveTokens: number;
  compactHeadroomTokens: number;
  warnGapTokens: number;
  blockedGapTokens: number;
  precomputeBufferFraction: number;
  thrashTurns: number;
  thrashTrips: number;
  microcompactKeepRecent: number;
  microcompactMinSavedTokens: number;
  microcompactImageTokens: number;
  blockingLimitOverride: string | undefined;
  disable1mContext: boolean;
  disableUnknownModelWindowEnforcement: boolean;
  standardWindowTokens: number;
  disabled1mWindowTokens: number;
  longWindowTokens: number;
  bareThousandsMin: number;
  bareThousandsMax: number;
  windowEnvPreviewChars: number;
  precomputeArmTokens: string | undefined;
  compactEnabled: boolean;
  compactPtlRetries: number;
  compactFailureLimit: number;
  compactRestoreFiles: number;
  compactRestoreFileTokens: number;
  compactRestoreTotalTokens: number;
  historyRetentionTurns: number;
  recorderRetention: number;
  sagaTimeoutMs: number;
  healthProbeMs: number;
}

function oneOf<T extends string>(value: string, allowed: readonly T[], fallback: T): T {
  return (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

/**
 * Odczytuje grupy zmiennych rdzenia ze środowiska i zwraca rozwiązaną konfigurację z wartościami
 * domyślnymi.
 */
function resolveCoreConfig(env: EnvSource): CoreConfig {
  const eventbus = readGroup(EVENTBUS, env);
  const clock = readGroup(CLOCK, env);
  const snapshot = readGroup(SNAPSHOT, env);
  const content = readGroup(CONTENT, env);
  const cost = readGroup(COST, env);
  const model = readGroup(MODEL, env);
  const context = readGroup(CONTEXT, env);
  const history = readGroup(HISTORY, env);
  const recorder = readGroup(RECORDER, env);
  const core = readGroup(CORE, env);
  return {
    journalPath: eventbus.JOURNAL_PATH,
    journalBackend: oneOf(eventbus.JOURNAL_BACKEND, ["jsonl", "memory"], "jsonl"),
    backpressure: oneOf(eventbus.BACKPRESSURE, ["drop-oldest", "block", "sample"], "drop-oldest"),
    queueMax: eventbus.QUEUE_MAX,
    clockMode: oneOf(clock.MODE, ["wall", "virtual"], "wall"),
    snapshotEveryTurns: snapshot.EVERY_N_TURNS,
    snapshotIncremental: snapshot.INCREMENTAL,
    contentStorePath: content.STORE_PATH,
    contentHash: oneOf(content.HASH, ["sha256", "blake3"], "sha256"),
    costBudgetUsd: cost.BUDGET_USD,
    costWarnRatio: cost.WARN_RATIO,
    modelCatalogPath: model.CATALOG_PATH,
    modelPricingRefreshS: model.PRICING_REFRESH_S,
    modelCacheDisabledFamilies: model.CACHE_DISABLED_FAMILIES,
    modelCacheDisabledModels: model.CACHE_DISABLED_MODELS,
    modelUnknownWindowTokens: model.UNKNOWN_WINDOW_TOKENS,
    modelStandardWindowTokens: model.STANDARD_WINDOW_TOKENS,
    modelOutputDefaultTokens: model.OUTPUT_DEFAULT_TOKENS,
    modelOutputUpperTokens: model.OUTPUT_UPPER_TOKENS,
    modelOutputFloorTokens: model.OUTPUT_FLOOR_TOKENS,
    modelLegacySmallOutputModels: model.LEGACY_SMALL_OUTPUT_MODELS,
    modelLegacySmallOutputTokens: model.LEGACY_SMALL_OUTPUT_TOKENS,
    modelLegacyMediumOutputModels: model.LEGACY_MEDIUM_OUTPUT_MODELS,
    modelLegacyMediumOutputTokens: model.LEGACY_MEDIUM_OUTPUT_TOKENS,
    contextPinMax: context.PIN_MAX,
    autoCompactWindow: context.AUTO_COMPACT_WINDOW,
    autoCompactPct: context.AUTO_COMPACT_PCT,
    autoCompactEnabled: context.AUTO_COMPACT_ENABLED,
    windowMinTokens: context.WINDOW_MIN_TOKENS,
    windowMaxTokens: context.WINDOW_MAX_TOKENS,
    outputReserveTokens: context.OUTPUT_RESERVE_TOKENS,
    compactHeadroomTokens: context.COMPACT_HEADROOM_TOKENS,
    warnGapTokens: context.WARN_GAP_TOKENS,
    blockedGapTokens: context.BLOCKED_GAP_TOKENS,
    precomputeBufferFraction: context.PRECOMPUTE_BUFFER_FRACTION,
    thrashTurns: context.THRASH_TURNS,
    thrashTrips: context.THRASH_TRIPS,
    microcompactKeepRecent: context.MICROCOMPACT_KEEP_RECENT,
    microcompactMinSavedTokens: context.MICROCOMPACT_MIN_SAVED_TOKENS,
    microcompactImageTokens: context.MICROCOMPACT_IMAGE_TOKENS,
    blockingLimitOverride: context.BLOCKING_LIMIT_OVERRIDE,
    disable1mContext: context.DISABLE_1M_CONTEXT,
    disableUnknownModelWindowEnforcement: context.DISABLE_UNKNOWN_MODEL_WINDOW_ENFORCEMENT,
    standardWindowTokens: context.STANDARD_WINDOW_TOKENS,
    disabled1mWindowTokens: context.DISABLED_1M_WINDOW_TOKENS,
    longWindowTokens: context.LONG_WINDOW_TOKENS,
    bareThousandsMin: context.BARE_THOUSANDS_MIN,
    bareThousandsMax: context.BARE_THOUSANDS_MAX,
    windowEnvPreviewChars: context.WINDOW_ENV_PREVIEW_CHARS,
    precomputeArmTokens: context.PRECOMPUTE_ARM_TOKENS,
    compactEnabled: context.COMPACT_ENABLED,
    compactPtlRetries: Math.max(0, context.COMPACT_PTL_RETRIES),
    compactFailureLimit: Math.max(1, context.COMPACT_FAILURE_LIMIT),
    compactRestoreFiles: Math.max(0, context.COMPACT_RESTORE_FILES),
    compactRestoreFileTokens: Math.max(0, context.COMPACT_RESTORE_FILE_TOKENS),
    compactRestoreTotalTokens: Math.max(0, context.COMPACT_RESTORE_TOTAL_TOKENS),
    historyRetentionTurns: history.RETENTION_TURNS,
    recorderRetention: recorder.RETENTION,
    sagaTimeoutMs: core.SAGA_TIMEOUT_MS,
    healthProbeMs: core.HEALTH_PROBE_MS,
  };
}

export { EVENTBUS, CLOCK, SNAPSHOT, CONTENT, COST, MODEL, CONTEXT, HISTORY, RECORDER, CORE, CORE_GROUPS, resolveCoreConfig };
export type { CoreConfig, JournalBackend, Backpressure, ClockMode, ContentHash };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
