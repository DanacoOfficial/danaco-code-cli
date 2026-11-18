// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł ustawień podsystemu agentów w tle. Odpowiada za grupę zmiennych TOOLS_AGENTS:
// limity argumentów, czasy oczekiwania, granice wyniku, polecenie Code CLI i katalog stanu.

import { defineGroup, groupNames, readGroup } from "../../config/index.ts";
import type { EnvSource, Values } from "../../config/index.ts";

// --- Grupa zmiennych TOOLS_AGENTS ---
/** Grupa zmiennych podsystemu agentów z wartościami domyślnymi pierwowzoru. */
const TOOLS_AGENTS = defineGroup("TOOLS_AGENTS", {
  BASE_DIR_TEMPLATE: { kind: "string", fallback: "/{host}/danaco-cache/accounts/{user}/agenci-w-tle" },
  TASK_MIN_CHARS: { kind: "number", fallback: 20 },
  TASK_MAX_CHARS: { kind: "number", fallback: 100000 },
  DESCRIPTION_MAX_CHARS: { kind: "number", fallback: 120 },
  MODEL_MAX_CHARS: { kind: "number", fallback: 200 },
  DIRECTORY_MAX_CHARS: { kind: "number", fallback: 4096 },
  MESSAGE_MAX_CHARS: { kind: "number", fallback: 50000 },
  NUMBER_MAX: { kind: "number", fallback: 100000 },
  MAX_TURNS: { kind: "number", fallback: 1000 },
  MAX_BUDGET_USD: { kind: "number", fallback: 1000 },
  MAX_SCOPE_DIRS: { kind: "number", fallback: 10 },
  RUNNING_LIMIT: { kind: "number", fallback: 5 },
  TOTAL_LIMIT: { kind: "number", fallback: 1000 },
  WAIT_MAX_S: { kind: "number", fallback: 3 },
  RESULT_WAIT_MAX_S: { kind: "number", fallback: 1800 },
  LIST_WAIT_MAX_S: { kind: "number", fallback: 600 },
  RESULT_POLL_MS: { kind: "number", fallback: 1000 },
  LIST_POLL_MS: { kind: "number", fallback: 1000 },
  START_WAIT_S: { kind: "number", fallback: 2 },
  START_POLL_MS: { kind: "number", fallback: 300 },
  RESULT_MAX_LINES: { kind: "number", fallback: 40 },
  RESULT_MAX_CHARS: { kind: "number", fallback: 4000 },
  FULL_RESULT_LIMIT: { kind: "number", fallback: 10000 },
  RESULT_STEP_MAX: { kind: "number", fallback: 60 },
  RESULT_REFRESH_S: { kind: "number", fallback: 2 },
  GOAL_LIMIT: { kind: "number", fallback: 120 },
  STEP_LIMIT: { kind: "number", fallback: 160 },
  ERROR_LIMIT: { kind: "number", fallback: 500 },
  REQUEST_MAX: { kind: "number", fallback: 300 },
  REFERENCE_MAX_CHARS: { kind: "number", fallback: 400 },
  REFERENCE_MAX_WORDS: { kind: "number", fallback: 10 },
  STOP_WAIT_S: { kind: "number", fallback: 2.5 },
  STOP_GRACE_S: { kind: "number", fallback: 15 },
  STOP_POLL_MS: { kind: "number", fallback: 300 },
  FOLLOW: { kind: "boolean", fallback: false },
  FOLLOW_STEP_S: { kind: "number", fallback: 30 },
  NOTIFY_DEFAULT: { kind: "string", fallback: "finish" },
  TYPES: { kind: "list", fallback: ["ogolny", "rozpoznanie", "wykonawca", "weryfikator", "orkiestrator"] },
  DEFAULT_TYPE: { kind: "string", fallback: "ogolny" },
  MODELS: { kind: "list", fallback: [] },
  DEFAULT_MODEL: { kind: "string", fallback: "" },
  CLI_COMMAND: { kind: "string", fallback: "danaco-code" },
  CLI_ARGS: { kind: "list", fallback: ["-p", "--output-format", "stream-json", "--input-format", "stream-json", "--verbose"] },
  WORK_TIME_S: { kind: "number", fallback: 14400 },
  IDLE_CLOSE_S: { kind: "number", fallback: 60 },
  IDLE_POLL_MS: { kind: "number", fallback: 500 },
  MAILBOX_RECHECK_MS: { kind: "number", fallback: 700 },
  MODEL_LABEL: { kind: "string", fallback: "Danaco Agent [danaco-agent-5-0]" },
});

/** Odczytane wartości grupy TOOLS_AGENTS. */
type AgentsSettings = Values<typeof TOOLS_AGENTS.members>;

// --- Odczyt ustawień ze środowiska ---
/** Czyta ustawienia z przekazanego środowiska; brak albo błąd daje wartość domyślną. */
function readAgentsSettings(env: EnvSource): AgentsSettings {
  return readGroup(TOOLS_AGENTS, env);
}

/** Nazwy zmiennych grupy: zmienna główna i zmienne podrzędne. */
function agentsVariableNames(): string[] {
  return groupNames(TOOLS_AGENTS);
}

export { TOOLS_AGENTS, agentsVariableNames, readAgentsSettings };
export type { AgentsSettings };
