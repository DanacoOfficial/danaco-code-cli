// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  chatSilenceTuning,
  filesLimitBulk,
  forcedLocks,
  limitsWaiting,
  lockKeys,
  locksStartupAccounts,
  messagesOrchestrator,
  minutesSupervisor,
  refusalTools,
  roleEvents,
  snapshot,
  withForcedLocks,
} from "../../../src/hooks/danaco/work-mode/account-variables.ts";
import type { ShellParser } from "../../../src/hooks/danaco/work-mode/account-variables.ts";
import { pythonDumps } from "../../../src/hooks/danaco/work-mode/python-value.ts";
import type { PyDict } from "../../../src/hooks/danaco/work-mode/python-value.ts";

interface Case {
  fn: string;
  env?: Record<string, string>;
  event?: PyDict | null;
  state?: PyDict;
  names?: string[];
  res: unknown;
}

/** Katalog z oczekiwaniami wygenerowanymi z oryginału. */
const FIXTURES = join(import.meta.dir, "fixtures");

/** Zastępczy katalog komunikatów: klucz bez parametrów albo klucz z parametrami posortowanymi. */
const messages = {
  text: (key: string, params?: Record<string, string>) => (params === undefined ? `TXT:${key}` : `${key}|${pythonDumps(params, true)}`),
  transformPairs: () => {},
};
const notice = { messages, modernize: (text: string) => text } as never;

/** Zastępczy parser poleceń zgodny z modułem użytym przy generowaniu oczekiwań. */
const parser: ShellParser = {
  commands: (command) => [[command.split(/\s+/).filter(Boolean).slice(0, 1), command.split(/\s+/).filter(Boolean).slice(1, 2).filter((word) => word === "sudo"), null]],
  name: (argv) => (argv.length > 0 ? (argv[0] as string).slice((argv[0] as string).lastIndexOf("/") + 1) : ""),
};

function load(name: string): Case[] {
  return JSON.parse(gunzipSync(readFileSync(join(FIXTURES, name))).toString("utf8")) as Case[];
}

function run(item: Case, withParser: boolean): unknown {
  const env = item.env ?? {};
  switch (item.fn) {
    case "locks_startup_accounts": return locksStartupAccounts(env);
    case "files_limit_bulk": return filesLimitBulk(10, env);
    case "limits_waiting": return limitsWaiting(env);
    case "cisza_czatu": return chatSilenceTuning(env);
    case "minutes_supervisor": return minutesSupervisor(env);
    case "messages_orchestrator": return messagesOrchestrator(env);
    case "snapshot": return snapshot(Object.keys(env).concat(["ABSENT"]), env);
    case "refusal_tools": return refusalTools(item.event ?? null, { notice, env, ...(withParser && { parser }) });
    case "forced_locks": return forcedLocks(item.event ?? null, env);
    case "role_events": return roleEvents(item.event ?? null, env);
    case "z_wymuszonymi_blokadami": return withForcedLocks(item.state as PyDict, item.event ?? null, env);
    case "lock_keys": return lockKeys(item.names as string[]);
    default: throw new Error(`unknown case ${item.fn}`);
  }
}

function mismatches(cases: Case[], withParser: boolean): string[] {
  const bad: string[] = [];
  for (const item of cases) {
    const actual = JSON.parse(JSON.stringify(run(item, withParser)));
    if (JSON.stringify(actual) !== JSON.stringify(item.res)) bad.push(`${item.fn} ${JSON.stringify(item.env)} ${JSON.stringify(item.event)} -> ${JSON.stringify(actual)} != ${JSON.stringify(item.res)}`);
  }
  return bad;
}

test("every account variable rule matches the original with the fallback shell analysis", () => {
  expect(mismatches(load("account-variables-fallback.json.gz"), false)).toEqual([]);
});

test("every account variable rule matches the original with an injected command parser", () => {
  expect(mismatches(load("account-variables-parser.json.gz"), true)).toEqual([]);
});

test("lock key names are deduplicated and unknown names are dropped", () => {
  expect(lockKeys(["bash", " mass ", "copy", "", "  ", "nope", "mass", "bash"])).toEqual(["bash", "masowe", "kopie"]);
});

test("a digit without a decimal value in a limit variable raises like the original", () => {
  expect(() => filesLimitBulk(10, { DANACO_CODE_CLI_MAIN_AGENT_BULK_LIMIT_ENABLED: "1", DANACO_MAIN_AGENT_BULK_FILES_MAX: "²" })).toThrow();
});
