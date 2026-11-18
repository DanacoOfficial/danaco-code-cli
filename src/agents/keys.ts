// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł kluczy konfiguracji sektora agentów. Odpowiada za definicje grup zmiennych DANACO_AGENT,
// DANACO_AGENTS, DANACO_WORKFLOW, DANACO_SESSION i DANACO_JOB oraz za odczyt ich wartości.

import { defineGroup, readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";

// --- Definicje grup zmiennych ---
/** Grupa pojedynczego agenta: model, wysiłek, tryb uruchomienia, izolacja, biblioteka ról, puls. */
const AGENT = defineGroup("AGENT", {
  DEFAULT_MODEL: { kind: "string", fallback: "s1" },
  DEFAULT_EFFORT: { kind: "string", fallback: "medium" },
  LAUNCH_MODE: { kind: "string", fallback: "nested" },
  ISOLATION: { kind: "string", fallback: "inherit" },
  ROLE_LIBRARY: { kind: "optional" },
  PAUSE_GRANULARITY: { kind: "string", fallback: "turn" },
  HEARTBEAT_MS: { kind: "number", fallback: 15000 },
});

/** Grupa floty agentów; wartość zero oznacza brak limitu dla danej miary. */
const AGENTS = defineGroup("AGENTS", {
  TREE_LAYOUT: { kind: "string", fallback: "vertical" },
  ROLE_PALETTE: { kind: "optional" },
  MAX_RUNNING: { kind: "number", fallback: 0 },
  MAX_DEPTH: { kind: "number", fallback: 0 },
  MAX_FANOUT: { kind: "number", fallback: 0 },
  MAX_LANES: { kind: "number", fallback: 0 },
});

/**
 * Grupa workflow: domyślna strategia, limit iteracji pętli, wzorce jakości, wznawianie i ścieżka
 * pamięci adresowanej treścią.
 */
const WORKFLOW = defineGroup("WORKFLOW", {
  DEFAULT_STRATEGY: { kind: "string", fallback: "pipeline" },
  MAX_LOOP_ITERATIONS: { kind: "number", fallback: 0 },
  QUALITY_DEFAULT: { kind: "boolean", fallback: false },
  RESUME_CACHE: { kind: "boolean", fallback: true },
  CAS_PATH: { kind: "optional" },
});

/** Grupa sesji: rodzaj bieżącej sesji odczytywany ze zmiennej skróconej DANACO_SESSION_KIND. */
const SESSION = defineGroup("SESSION", {
  KIND: { kind: "string", fallback: "interactive" },
});

/**
 * Grupa zadań w tle: okres łaski sieroty, wiek martwej epoki, limity rozmiaru pliku stanu i
 * rejestru workerów oraz limit komórek terminala; wartości domyślne jak w pierwowzorze.
 */
const JOB = defineGroup("JOB", {
  ORPHAN_GRACE_MS: { kind: "number", fallback: 5000 },
  DEAD_EPOCH_MS: { kind: "number", fallback: 172800000 },
  STATE_MAX_BYTES: { kind: "number", fallback: 8388608 },
  ROSTER_MAX_BYTES: { kind: "number", fallback: 8388608 },
  TERMINAL_MAX_CELLS: { kind: "number", fallback: 10000 },
});

// --- Odczyt wartości grup ---
/** Odczytuje wartości grupy pojedynczego agenta; bez środowiska używa domyślnego z src/config. */
function readAgentConfig(env?: EnvSource) {
  return readGroup(AGENT, env);
}

/** Odczytuje wartości grupy floty agentów. */
function readAgentsConfig(env?: EnvSource) {
  return readGroup(AGENTS, env);
}

/** Odczytuje wartości grupy workflow. */
function readWorkflowConfig(env?: EnvSource) {
  return readGroup(WORKFLOW, env);
}

/** Odczytuje wartości grupy sesji. */
function readSessionConfig(env?: EnvSource) {
  return readGroup(SESSION, env);
}

/** Odczytuje wartości grupy zadań w tle. */
function readJobConfig(env?: EnvSource) {
  return readGroup(JOB, env);
}

export {
  AGENT,
  AGENTS,
  WORKFLOW,
  SESSION,
  JOB,
  readAgentConfig,
  readAgentsConfig,
  readWorkflowConfig,
  readSessionConfig,
  readJobConfig,
};
