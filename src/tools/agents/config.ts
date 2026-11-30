// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: konfiguracja grupy zmiennych TOOLS_AGENTS podsystemu agentów w tle.
// Odpowiedzialność: moduł definiuje grupę zmiennych środowiskowych TOOLS_AGENTS wraz z wartościami
// domyślnymi oraz odczytuje je do znormalizowanej struktury ustawień obejmującej limity argumentów,
// czasy oczekiwania, granice wyniku, polecenie Code CLI i szablon katalogu stanu.
// Zależności: moduł korzysta z funkcji definicji i odczytu grupy oraz z wyliczenia nazw zmiennych
// modułu konfiguracji.

import { defineGroup, groupNames, readGroup } from "../../config/index.ts";
import type { EnvSource, Values } from "../../config/index.ts";

/**
 * Definicja grupy zmiennych środowiskowych TOOLS_AGENTS wraz z wartością domyślną każdej zmiennej.
 * Grupa obejmuje szablon katalogu stanu, granice długości argumentów, limity liczby i współbieżności
 * agentów, limity agentów zdalnych (współbieżność, kolejka oczekujących, wznowienia połączenia),
 * czasy oczekiwania i odpytywania, granice objętości wyniku oraz polecenie i argumenty Code CLI
 * uruchamiające proces agenta w tle.
 */
const TOOLS_AGENTS = defineGroup("TOOLS_AGENTS", {
  BASE_DIR_TEMPLATE: { kind: "string", fallback: "{data}/agents/{user}" },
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
  REMOTE_RUNNING_LIMIT: { kind: "number", fallback: 2 },
  REMOTE_QUEUE_LIMIT: { kind: "number", fallback: 16 },
  REMOTE_RESUME_MAX: { kind: "number", fallback: 3 },
  REMOTE_RESUME_DELAY_S: { kind: "number", fallback: 5 },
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

/** Znormalizowany zestaw ustawień podsystemu agentów odczytany z grupy zmiennych TOOLS_AGENTS. */
type AgentsSettings = Values<typeof TOOLS_AGENTS.members>;

/**
 * Odczytuje grupę zmiennych TOOLS_AGENTS z podanego źródła środowiska i zwraca znormalizowaną
 * strukturę ustawień podsystemu agentów.
 *
 * @param env Źródło zmiennych środowiskowych, z którego odczytywane są wartości grupy.
 * @returns Struktura ustawień podsystemu agentów.
 */
function readAgentsSettings(env: EnvSource): AgentsSettings {
  return readGroup(TOOLS_AGENTS, env);
}

/**
 * Zwraca nazwy wszystkich zmiennych środowiskowych grupy TOOLS_AGENTS: zmiennej głównej oraz
 * zmiennych podrzędnych.
 *
 * @returns Lista nazw zmiennych środowiskowych grupy.
 */
function agentsVariableNames(): string[] {
  return groupNames(TOOLS_AGENTS);
}

export { TOOLS_AGENTS, agentsVariableNames, readAgentsSettings };
export type { AgentsSettings };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
