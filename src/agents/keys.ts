// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł kluczy konfiguracji sektora agentów. Odpowiada za definicje grup zmiennych DANACO_AGENT,
// DANACO_AGENTS, DANACO_WORKFLOW i DANACO_SESSION oraz za odczyt ich wartości jednym mechanizmem.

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

export {
  AGENT,
  AGENTS,
  WORKFLOW,
  SESSION,
  readAgentConfig,
  readAgentsConfig,
  readWorkflowConfig,
  readSessionConfig,
};
