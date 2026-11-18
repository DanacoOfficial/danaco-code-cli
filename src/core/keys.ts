// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł kluczy konfiguracji sektora rdzenia. Odpowiada za grupy zmiennych DANACO_* używane przez
// src/core (dziennik, zegar, migawki, magazyn treści, koszt, modele, kontekst, historia,
// rejestrator)
// oraz za ich odczyt do typowanego obiektu CoreConfig z walidacją wartości wyliczanych.
import { defineGroup, readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";

// --- Definicje grup zmiennych sektora ---
/**
 * Grupa EVENTBUS: ścieżka i rodzaj dziennika, polityka przeciwciśnienia i limit kolejki.
 */
const EVENTBUS = defineGroup("EVENTBUS", {
  JOURNAL_PATH: { kind: "string", fallback: "" },
  JOURNAL_BACKEND: { kind: "string", fallback: "jsonl" },
  BACKPRESSURE: { kind: "string", fallback: "drop-oldest" },
  QUEUE_MAX: { kind: "number", fallback: 10000 },
});

/**
 * Grupa CLOCK: tryb zegara rdzenia (`wall` albo `virtual`).
 */
const CLOCK = defineGroup("CLOCK", {
  MODE: { kind: "string", fallback: "wall" },
});

/**
 * Grupa SNAPSHOT: co ile tur robić migawkę i czy zapisywać ją przyrostowo.
 */
const SNAPSHOT = defineGroup("SNAPSHOT", {
  EVERY_N_TURNS: { kind: "number", fallback: 10 },
  INCREMENTAL: { kind: "boolean", fallback: true },
});

/**
 * Grupa CONTENT: ścieżka magazynu treści i funkcja skrótu bloków.
 */
const CONTENT = defineGroup("CONTENT", {
  STORE_PATH: { kind: "string", fallback: "" },
  HASH: { kind: "string", fallback: "sha256" },
});

/**
 * Grupa COST: budżet w USD (0 = bez limitu) i próg ostrzeżenia jako ułamek budżetu.
 */
const COST = defineGroup("COST", {
  BUDGET_USD: { kind: "number", fallback: 0 },
  WARN_RATIO: { kind: "number", fallback: 0.8 },
});

/**
 * Grupa MODEL: ścieżka katalogu modeli i odstęp odświeżania cennika w sekundach.
 */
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

/**
 * Grupa CONTEXT: okno i progi kompaktacji, limity przypięć, parametry mikrokompaktacji oraz granice
 * walidacji zmiennej okna autokompaktacji.
 */
const CONTEXT = defineGroup("CONTEXT", {
  WINDOW_TOKENS: { kind: "number", fallback: 1000000 },
  COMPACT_TRIGGER_RATIO: { kind: "number", fallback: 0.85 },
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
});

/**
 * Grupa HISTORY: liczba tur trzymanych w historii (0 = bez ograniczenia).
 */
const HISTORY = defineGroup("HISTORY", {
  RETENTION_TURNS: { kind: "number", fallback: 0 },
});

/**
 * Grupa RECORDER: liczba wpisów trzymanych przez rejestrator osi czasu.
 */
const RECORDER = defineGroup("RECORDER", {
  RETENTION: { kind: "number", fallback: 100000 },
});

/**
 * Grupa CORE: limit czasu sagi i odstęp sond zdrowia.
 */
const CORE = defineGroup("CORE", {
  SAGA_TIMEOUT_MS: { kind: "number", fallback: 30000 },
  HEALTH_PROBE_MS: { kind: "number", fallback: 5000 },
});

/**
 * Wszystkie grupy sektora w kolejności, do inspektora konfiguracji.
 */
const CORE_GROUPS = [EVENTBUS, CLOCK, SNAPSHOT, CONTENT, COST, MODEL, CONTEXT, HISTORY, RECORDER, CORE] as const;

// --- Typy wartości wyliczanych i typowana konfiguracja rdzenia ---
/**
 * Rodzaj dziennika: plik JSONL albo pamięć.
 */
type JournalBackend = "jsonl" | "memory";
/**
 * Polityka pełnej kolejki subskrypcji: usuń najstarsze, blokuj bez limitu albo odrzucaj nowe.
 */
type Backpressure = "drop-oldest" | "block" | "sample";
/**
 * Tryb zegara rdzenia.
 */
type ClockMode = "wall" | "virtual";
/**
 * Funkcja skrótu bloków magazynu treści.
 */
type ContentHash = "sha256" | "blake3";

/**
 * Typowana konfiguracja sektora po odczycie grup i walidacji wyliczeń.
 */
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
  contextWindowTokens: number;
  contextCompactTriggerRatio: number;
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
  historyRetentionTurns: number;
  recorderRetention: number;
  sagaTimeoutMs: number;
  healthProbeMs: number;
}

// --- Odczyt konfiguracji ze środowiska z walidacją wyliczeń ---
/**
 * Zwraca wartość, jeśli należy do dozwolonych, inaczej wartość domyślną.
 */
function oneOf<T extends string>(value: string, allowed: readonly T[], fallback: T): T {
  return (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

/**
 * Czyta wszystkie grupy sektora ze środowiska (skrócone nazwy pod zmienną główną) i składa
 * `CoreConfig`; niepoprawne wyliczenia wracają do wartości domyślnych.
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
    contextWindowTokens: context.WINDOW_TOKENS,
    contextCompactTriggerRatio: context.COMPACT_TRIGGER_RATIO,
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
    historyRetentionTurns: history.RETENTION_TURNS,
    recorderRetention: recorder.RETENTION,
    sagaTimeoutMs: core.SAGA_TIMEOUT_MS,
    healthProbeMs: core.HEALTH_PROBE_MS,
  };
}

export { EVENTBUS, CLOCK, SNAPSHOT, CONTENT, COST, MODEL, CONTEXT, HISTORY, RECORDER, CORE, CORE_GROUPS, resolveCoreConfig };
export type { CoreConfig, JournalBackend, Backpressure, ClockMode, ContentHash };
