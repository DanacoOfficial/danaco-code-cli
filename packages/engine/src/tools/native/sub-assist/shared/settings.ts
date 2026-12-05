// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/shared/settings.ts
// Responsibility:   Moduł settings.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { EnvSource } from "../../core/index.ts";
import type { AssistantId } from "./profile.ts";

/** To klucz programu i obszar w katalogu sesji. */
const AREA = "sub-assist";
/** To przedrostek zmiennych Operatora programu. */
const PREFIX = "DANACO_CODE_CLI_TOOLS_SUB_ASSIST_";

/** To nazwy interfejsów pobieranych przez `context.service`. */
const SERVICES = {
  model: "sub_assist_model",
  mainContext: "sub_assist_main_context",
  window: "sub_assist_window",
  queue: "sub_assist_queue",
  mainAgent: "sub_assist_main_agent",
  mainStream: "sub_assist_main_stream",
  mainControl: "sub_assist_main_control",
  schedule: "sub_assist_schedule",
} as const;

/** Nazwa interfejsu narzędzi asystenta; każdy asystent ma własny zestaw. */
function toolsService(id: AssistantId): string {
  return "sub_assist_tools_" + id;
}

/** To nazwa interfejsu działającego sterownika guard asystenta. */
function guardService(id: AssistantId): string {
  return "sub_assist_guard_" + id;
}

/** Flagi wiersza poleceń Code CLI, które wybierają model, prompt systemowy, narzędzia albo limit odpowiedzi. */
const RESERVED_FLAGS: readonly string[] = ["--model", "--fallback-model", "--system-prompt", "--system-prompt-file", "--append-system-prompt", "--append-system-prompt-file", "--tools", "--allowed-tools", "--allowedTools", "--max-turns", "--max-tokens"];

/** Ustawienia Operatora wspólne dla trzech asystentów; żadne nie wybiera modelu ani limitu tokenów odpowiedzi. */
interface AssistSettings {
  contentMax: number;
  proposalsMax: number;
  mainContextChars: number;
  instructionsChars: number;
  sideChars: number;
  toolRounds: number;
  toolResultChars: number;
  turnTimeS: number;
  listLimit: number;
  lockTimeoutMs: number;
  lockStaleMs: number;
  cliCommand: string;
  cliArgs: string[];
}

function numberSetting(env: EnvSource, name: string, fallback: number): number {
  const raw = (env[PREFIX + name] ?? "").trim();
  if (raw === "") return fallback;
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

function textSetting(env: EnvSource, name: string, fallback: string): string {
  const raw = (env[PREFIX + name] ?? "").trim();
  return raw === "" ? fallback : raw;
}

function listSetting(env: EnvSource, name: string, fallback: string[]): string[] {
  const raw = (env[PREFIX + name] ?? "").trim();
  return raw === "" ? fallback : raw.split(/\s+/);
}

/** Usuwa z argumentów Operatora flagi zastrzeżone wraz z ich wartościami. */
function withoutReserved(args: readonly string[]): string[] {
  const kept: string[] = [];
  let skipValue = false;
  for (const arg of args) {
    if (skipValue) {
      skipValue = false;
      continue;
    }
    const flag = arg.split("=", 1)[0] ?? arg;
    if (RESERVED_FLAGS.includes(flag)) {
      skipValue = !arg.includes("=");
      continue;
    }
    kept.push(arg);
  }
  return kept;
}

function readAssistSettings(env: EnvSource): AssistSettings {
  return {
    contentMax: numberSetting(env, "CONTENT_MAX", 100_000),
    proposalsMax: numberSetting(env, "PROPOSALS_MAX", 500),
    mainContextChars: numberSetting(env, "MAIN_CONTEXT_CHARS", 240_000),
    instructionsChars: numberSetting(env, "INSTRUCTIONS_CHARS", 60_000),
    sideChars: numberSetting(env, "SIDE_CHARS", 120_000),
    toolRounds: numberSetting(env, "TOOL_ROUNDS", 8),
    toolResultChars: numberSetting(env, "TOOL_RESULT_CHARS", 8000),
    turnTimeS: numberSetting(env, "TURN_TIME_S", 300),
    listLimit: numberSetting(env, "LIST_LIMIT", 50),
    lockTimeoutMs: numberSetting(env, "LOCK_TIMEOUT_MS", 5000),
    lockStaleMs: numberSetting(env, "LOCK_STALE_MS", 30_000),
    cliCommand: textSetting(env, "CLI_COMMAND", "danaco-code"),
    cliArgs: withoutReserved(listSetting(env, "CLI_ARGS", ["-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--no-session-persistence"])),
  };
}

export { AREA, PREFIX, SERVICES, RESERVED_FLAGS, toolsService, guardService, numberSetting, textSetting, readAssistSettings, withoutReserved };
export type { AssistSettings };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
