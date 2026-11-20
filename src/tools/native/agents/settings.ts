// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { EnvSource } from "../core/index.ts";

/** Przedrostek zmiennych Operatora programu agents. */
const PREFIX = "DANACO_TOOLS_AGENTS_";

/** Wartości domyślne roli zespołu; pola pominięte nie zmieniają wartości domyślnych konta. */
interface RoleDefaults {
  type?: string;
  worktree?: boolean;
  model?: string;
  effort?: string;
  maxTurns?: number;
  budgetUsd?: number;
  writeScope?: string[];
}

/** Wartości wbudowane ról; Operator nadpisuje je zmienną `ROLE_<ROLA>` z obiektem JSON. */
const ROLE_DEFAULTS: Readonly<Record<string, RoleDefaults>> = {
  researcher: { type: "rozpoznanie", worktree: false },
  executor: { type: "wykonawca", worktree: true },
  controller: { type: "weryfikator", worktree: false },
  debugger: { type: "wykonawca", worktree: true },
};

/** Ustawienia Operatora programu agents; agent nie ma parametru, który je zmienia. */
interface AgentsSettings {
  maxParallel: number;
  totalLimit: number;
  budgetTotalUsd: number;
  maxTurns: number;
  maxBudgetUsd: number;
  taskMinChars: number;
  taskMaxChars: number;
  messageMaxChars: number;
  summaryChars: number;
  goalChars: number;
  stepChars: number;
  workTimeS: number;
  cliCommand: string;
  cliArgs: string[];
  modelFlag: string;
  turnsFlag: string;
  effortFlag: string;
  budgetFlag: string;
  notify: string;
  models: string[];
  defaultModel: string;
  defaultType: string;
  passEnv: string[];
  roles: Record<string, RoleDefaults>;
}

function numberSetting(env: EnvSource, name: string, fallback: number): number {
  const raw = (env[PREFIX + name] ?? "").trim();
  if (raw === "") return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

function textSetting(env: EnvSource, name: string, fallback: string): string {
  const raw = env[PREFIX + name];
  return raw === undefined ? fallback : raw.trim();
}

/** Lista z tablicy JSON albo z wartości rozdzielonych przecinkami lub odstępami. */
function listSetting(env: EnvSource, name: string, fallback: string[]): string[] {
  const raw = (env[PREFIX + name] ?? "").trim();
  if (raw === "") return fallback;
  if (raw.startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map((item) => String(item));
    } catch {
      return fallback;
    }
  }
  return raw.split(/[,\s]+/).filter((item) => item !== "");
}

function typed<T>(value: unknown, kind: "string" | "number" | "boolean"): T | undefined {
  return typeof value === kind ? (value as T) : undefined;
}

/** Wartości roli z obiektu JSON Operatora (`type`, `worktree`, `model`, `effort`, `max_turns`, `budget_usd`, `write_scope`); pola błędnego typu są pomijane. */
function roleOverride(raw: string | undefined): RoleDefaults {
  let parsed: unknown;
  try {
    parsed = JSON.parse((raw ?? "").trim() || "{}");
  } catch {
    return {};
  }
  if (typeof parsed !== "object" || parsed === null) return {};
  const given = parsed as Record<string, unknown>;
  const scope = given["write_scope"];
  const found: Record<string, unknown> = {
    type: typed<string>(given["type"], "string"),
    worktree: typed<boolean>(given["worktree"], "boolean"),
    model: typed<string>(given["model"], "string"),
    effort: typed<string>(given["effort"], "string"),
    maxTurns: typed<number>(given["max_turns"], "number"),
    budgetUsd: typed<number>(given["budget_usd"], "number"),
    writeScope: Array.isArray(scope) ? scope.map((item) => String(item)) : undefined,
  };
  return Object.fromEntries(Object.entries(found).filter(([, value]) => value !== undefined)) as RoleDefaults;
}

function roleSettings(env: EnvSource): Record<string, RoleDefaults> {
  return Object.fromEntries(Object.entries(ROLE_DEFAULTS).map(([role, defaults]) => [role, { ...defaults, ...roleOverride(env[PREFIX + "ROLE_" + role.toUpperCase()]) }]));
}

function readAgentsSettings(env: EnvSource): AgentsSettings {
  return {
    maxParallel: numberSetting(env, "MAX_PARALLEL", 5),
    totalLimit: numberSetting(env, "TOTAL_LIMIT", 1000),
    budgetTotalUsd: numberSetting(env, "BUDGET_USD_TOTAL", 0),
    maxTurns: numberSetting(env, "MAX_TURNS", 1000),
    maxBudgetUsd: numberSetting(env, "MAX_BUDGET_USD", 1000),
    taskMinChars: numberSetting(env, "TASK_MIN_CHARS", 20),
    taskMaxChars: numberSetting(env, "TASK_MAX_CHARS", 100_000),
    messageMaxChars: numberSetting(env, "MESSAGE_MAX_CHARS", 50_000),
    summaryChars: numberSetting(env, "SUMMARY_CHARS", 600),
    goalChars: numberSetting(env, "GOAL_LIMIT", 120),
    stepChars: numberSetting(env, "STEP_LIMIT", 160),
    workTimeS: numberSetting(env, "WORK_TIME_S", 14_400),
    cliCommand: textSetting(env, "CLI_COMMAND", "danaco-code"),
    cliArgs: listSetting(env, "CLI_ARGS", ["-p", "--output-format", "stream-json", "--verbose"]),
    modelFlag: textSetting(env, "CLI_MODEL_FLAG", "--model"),
    turnsFlag: textSetting(env, "CLI_TURNS_FLAG", "--max-turns"),
    effortFlag: textSetting(env, "CLI_EFFORT_FLAG", "--effort"),
    budgetFlag: textSetting(env, "CLI_BUDGET_FLAG", "--max-budget-usd"),
    notify: textSetting(env, "NOTIFY", "finish"),
    models: listSetting(env, "MODELS", []),
    defaultModel: textSetting(env, "DEFAULT_MODEL", ""),
    defaultType: textSetting(env, "DEFAULT_TYPE", "ogolny"),
    passEnv: listSetting(env, "PASS_ENV", []),
    roles: roleSettings(env),
  };
}

export { PREFIX, readAgentsSettings };
export type { AgentsSettings, RoleDefaults };
