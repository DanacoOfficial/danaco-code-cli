// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł kluczy konfiguracji sektora rdzenia. Odpowiada za grupy zmiennych DANACO_* używane przez
// src/core (dziennik, zegar, migawki, magazyn treści, koszt, modele, kontekst, historia, rejestrator)
// oraz za ich odczyt do typowanego obiektu CoreConfig z walidacją wartości wyliczanych.
import { defineGroup, readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";

// --- Definicje grup zmiennych sektora ---
const EVENTBUS = defineGroup("EVENTBUS", {
  JOURNAL_PATH: { kind: "string", fallback: "" },
  JOURNAL_BACKEND: { kind: "string", fallback: "jsonl" },
  BACKPRESSURE: { kind: "string", fallback: "drop-oldest" },
  QUEUE_MAX: { kind: "number", fallback: 10000 },
});

const CLOCK = defineGroup("CLOCK", {
  MODE: { kind: "string", fallback: "wall" },
});

const SNAPSHOT = defineGroup("SNAPSHOT", {
  EVERY_N_TURNS: { kind: "number", fallback: 10 },
  INCREMENTAL: { kind: "boolean", fallback: true },
});

const CONTENT = defineGroup("CONTENT", {
  STORE_PATH: { kind: "string", fallback: "" },
  HASH: { kind: "string", fallback: "sha256" },
});

const COST = defineGroup("COST", {
  BUDGET_USD: { kind: "number", fallback: 0 },
  WARN_RATIO: { kind: "number", fallback: 0.8 },
});

const MODEL = defineGroup("MODEL", {
  CATALOG_PATH: { kind: "string", fallback: "" },
  PRICING_REFRESH_S: { kind: "number", fallback: 3600 },
});

const CONTEXT = defineGroup("CONTEXT", {
  WINDOW_TOKENS: { kind: "number", fallback: 1000000 },
  COMPACT_TRIGGER_RATIO: { kind: "number", fallback: 0.85 },
  PIN_MAX: { kind: "number", fallback: 64 },
});

const HISTORY = defineGroup("HISTORY", {
  RETENTION_TURNS: { kind: "number", fallback: 0 },
});

const RECORDER = defineGroup("RECORDER", {
  RETENTION: { kind: "number", fallback: 100000 },
});

const CORE = defineGroup("CORE", {
  SAGA_TIMEOUT_MS: { kind: "number", fallback: 30000 },
  HEALTH_PROBE_MS: { kind: "number", fallback: 5000 },
});

const CORE_GROUPS = [EVENTBUS, CLOCK, SNAPSHOT, CONTENT, COST, MODEL, CONTEXT, HISTORY, RECORDER, CORE] as const;

// --- Typy wartości wyliczanych i typowana konfiguracja rdzenia ---
type JournalBackend = "jsonl" | "memory";
type Backpressure = "drop-oldest" | "block" | "sample";
type ClockMode = "wall" | "virtual";
type ContentHash = "sha256" | "blake3";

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
  contextWindowTokens: number;
  contextCompactTriggerRatio: number;
  contextPinMax: number;
  historyRetentionTurns: number;
  recorderRetention: number;
  sagaTimeoutMs: number;
  healthProbeMs: number;
}

// --- Odczyt konfiguracji ze środowiska z walidacją wyliczeń ---
function oneOf<T extends string>(value: string, allowed: readonly T[], fallback: T): T {
  return (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

function resolveCoreConfig(env: EnvSource = process.env): CoreConfig {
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
    contextWindowTokens: context.WINDOW_TOKENS,
    contextCompactTriggerRatio: context.COMPACT_TRIGGER_RATIO,
    contextPinMax: context.PIN_MAX,
    historyRetentionTurns: history.RETENTION_TURNS,
    recorderRetention: recorder.RETENTION,
    sagaTimeoutMs: core.SAGA_TIMEOUT_MS,
    healthProbeMs: core.HEALTH_PROBE_MS,
  };
}

export { EVENTBUS, CLOCK, SNAPSHOT, CONTENT, COST, MODEL, CONTEXT, HISTORY, RECORDER, CORE, CORE_GROUPS, resolveCoreConfig };
export type { CoreConfig, JournalBackend, Backpressure, ClockMode, ContentHash };
