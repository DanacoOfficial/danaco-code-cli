// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { afterAll, beforeAll, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join, relative } from "node:path";
import * as G from "../../../src/hooks/danaco/work-mode/loop-guard.ts";
import * as L from "../../../src/hooks/danaco/work-mode/limits.ts";
import { pythonDumps } from "../../../src/hooks/danaco/work-mode/python-value.ts";
import { empty } from "../../../src/hooks/danaco/work-mode/state.ts";
import { MODES_DIRECTORY, cases, createBase, expected, noticeDeps } from "./rules-fixture.ts";

const input = cases("limits-loop-cases.json");
const original = expected("limits-loop-expected.json.gz");
const SID = "abcdef12-0000-0000-0000-000000000000";
let base = "";
let now = 1763467200.0;
const clock = { now: () => now * 1000, monotonicNow: () => 0, setTimeout: () => () => {} };
const actual: any = {};

const dumps = (value: unknown): string => pythonDumps(value as never, false, false);

function call(base: string, run: () => unknown): Record<string, unknown> {
  try {
    const value = run();
    return { v: dumps(value === undefined ? null : value).replaceAll(base, "<B>") };
  } catch (failure) {
    return { e: (failure as Error).name, m: (failure as Error).message.slice(0, 200).replaceAll(base, "<B>") };
  }
}

function tree(directory: string, root: string): Record<string, string> {
  const result: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else result[relative(directory, path)] = readFileSync(path, "utf8").replaceAll(root, "<B>");
    }
  };
  walk(directory);
  return result;
}

beforeAll(() => {
  ({ base } = createBase());
  const sessions = join(base, "ll_sessions");
  const stateDirectory = join(base, "ll_state");
  const sessionDirectory = join(sessions, "acct", "2025-11-18-abcdef12");
  mkdirSync(sessionDirectory, { recursive: true });
  const baseEnv = { HOME: "/home/cmp", TMPDIR: join(base, "tmp"), PATH: "/usr/bin:/bin", LANG: "C.UTF-8", DANACO_CODE_CLI_VARIABLES_FILE: join(base, "gw.json"), DANACO_SESSIONS_ROOT: sessions };
  const notice = noticeDeps();
  const limitsDeps = (extra: Record<string, string> = {}): L.LimitsDeps => {
    const env = { ...baseEnv, ...extra };
    return { notice, clock, env, codeDirectory: MODES_DIRECTORY, cost: { env, codeDirectory: MODES_DIRECTORY }, hostname: hostname(), pid: 4242 };
  };
  const loopDeps = (extra: Record<string, string> = {}): G.LoopDeps => {
    const env = { ...baseEnv, ...extra };
    return { notice, clock, env, codeDirectory: MODES_DIRECTORY, cost: { env, codeDirectory: MODES_DIRECTORY }, sessionDir: () => sessionDirectory, pid: 4242 };
  };
  const run = (run: () => unknown) => call(base, run);

  for (const [name, payload] of Object.entries(input.config_files)) writeFileSync(join(base, `ll_cfg_${name}.json`), JSON.stringify(payload));
  writeFileSync(join(base, "ll_cfg_invalid.json"), "{");
  const configs: Record<string, string> = {};
  for (const name of Object.keys(input.config_files)) configs[name] = join(base, `ll_cfg_${name}.json`);
  configs["invalid"] = join(base, "ll_cfg_invalid.json");
  configs["missing"] = join(base, "ll_cfg_missing.json");
  configs["default"] = "";
  actual.configuration = {};
  for (const [name, path] of Object.entries(configs)) {
    const deps = limitsDeps(path ? { DANACO_LIMITS_CONFIG: path } : {});
    actual.configuration[name] = run(() => L.configuration(deps));
    actual.configuration[name + "_parse"] = run(() => L.parseArgument(deps, "", undefined));
  }

  const transcript = join(base, "ll_transcript.jsonl");
  writeFileSync(transcript, "");
  const state: any = empty("sess");
  const records: Record<string, unknown>[] = [];
  const cwd = join(base, "fs");
  const deps = limitsDeps();
  const limitRules = L.limitRulesFor({ notice, env: deps.env, codeDirectory: MODES_DIRECTORY, hostname: hostname() });
  for (const step of input.limit_steps) {
    const op = step.op as string;
    if ("now" in step) now = step.now;
    const record: Record<string, unknown> = { op };
    if (op === "parse") record["ret"] = step.args.map((a: string) => run(() => L.parseArgument(deps, a)));
    else if (op === "format") record["ret"] = step.args.map((a: number) => run(() => L.formatNumber(a)));
    else if (op === "scope_on") record["ret"] = step.args.map((a: string) => run(() => L.enableScope(deps, state, a, cwd)));
    else if (op === "scope_off") record["ret"] = run(() => L.disableScope(deps, state));
    else if (op === "limit_on") {
      for (const [key, value] of Object.entries(step.state_extra ?? {})) Object.assign(state[key], structuredClone(value));
      record["ret"] = run(() => L.enableLimit(deps, state, step.argument, transcript, now));
    } else if (op === "limit_off") record["ret"] = run(() => L.disableLimit(deps, state));
    else if (op === "transcript") {
      for (const line of step.lines) appendFileSync(transcript, pythonDumps(line, false, true) + "\n");
      record["ret"] = null;
    } else if (op === "at_event") record["ret"] = run(() => L.atEvent(deps, state, transcript, SID, stateDirectory, now));
    else if (op === "refusal") record["ret"] = run(() => L.refusalAfterExhaustion(deps, state, step.tool, step.input, step.shell, step.targets, limitRules));
    else if (op === "is_issue") record["ret"] = step.args.map((a: string) => run(() => L.isLimitIssue(state, a)));
    else if (op === "resolve") record["ret"] = run(() => L.resolve(deps, state, step.accept, step.argument, now));
    record["state"] = dumps(state).replaceAll(base, "<B>");
    records.push(record);
  }
  actual.limits = records;
  actual.limits_files = tree(sessions, base);
  actual.limits_state_files = (() => {
    try {
      return tree(stateDirectory, base);
    } catch {
      return {};
    }
  })();

  const loopTranscript = join(base, "ll_loop_transcript.jsonl");
  writeFileSync(loopTranscript, "");
  const loopConfigPath = join(base, "ll_loop_config.json");
  writeFileSync(loopConfigPath, JSON.stringify(input.loop_config));
  const guard = loopDeps({ DANACO_LOOP_CONFIG: loopConfigPath });
  actual.loop_configuration = run(() => G.configuration(guard));
  const loopState: any = empty("sess");
  const loopRecords: Record<string, unknown>[] = [];
  now = 1763467200.0;
  for (const step of input.loop_steps) {
    const op = step.op as string;
    if ("now" in step) now = step.now;
    const record: Record<string, unknown> = { op };
    if (op === "set") {
      let target = loopState;
      for (const key of step.path.slice(0, -1)) {
        if (!(key in target)) target[key] = {};
        target = target[key];
      }
      target[step.path.at(-1)] = structuredClone(step.value);
    } else if (op === "transcript") {
      for (const line of step.lines) appendFileSync(loopTranscript, pythonDumps(line, false, true) + "\n");
    } else if (op === "at_tool") record["ret"] = run(() => G.atTool(guard, loopState, step.name, step.input, loopTranscript, SID, now));
    else if (op === "stage") record["ret"] = run(() => G.atStage(guard, loopState, loopTranscript, SID, now));
    else if (op === "message") record["ret"] = run(() => G.messageDanacoOfficial(guard, loopState));
    else if (op === "resolve") record["ret"] = run(() => G.resolve(guard, loopState, step.accept));
    else if (op === "is_issue") record["ret"] = step.args.map((a: string) => run(() => G.isIssue(loopState, a)));
    else if (op === "issue") record["ret"] = run(() => G.pendingIssue(loopState));
    record["state"] = dumps(loopState).replaceAll(base, "<B>");
    loopRecords.push(record);
  }
  actual.loop = loopRecords;
  actual.loop_files = tree(sessions, base);
  actual.context_sizes = [run(() => G.contextSize(loopTranscript)), run(() => G.contextSize(join(base, "none.jsonl")))];
  actual.digests = [["Bash", { command: "ls" }], ["Read", { b: 1, a: "zażółć" }], ["X", null]].map((a: any) => run(() => G.digest(a[0], a[1])));
  actual.write_project = [
    ["Edit", { file_path: "/proj/a.py" }], ["Edit", { file_path: "/proj/work/a" }], ["Write", { file_path: "/tmp/x" }], ["Bash", { command: "echo a > b" }],
    ["Bash", { command: "echo a > /dev/null" }], ["Bash", { command: "git commit -m x" }], ["Bash", { command: "ls" }], ["Bash", { command: "cp a b >> /tmp/zz" }],
    ["mcp__Danaco__Write", { file_path: "/p/x" }], ["NotebookEdit", { notebook_path: "/n/x" }], ["Grep", {}],
  ].map((a: any) => run(() => G.writesProject(a[0], a[1])));
});

afterAll(() => rmSync(base, { recursive: true, force: true }));

test("the budget configuration and default values match the original for valid, broken and missing files", () => {
  expect(actual.configuration).toEqual(original.configuration);
});

test("the budget flow gives the same messages and state after every step as the original", () => {
  expect(actual.limits).toEqual(original.limits);
});

test("the budget flow writes the same report files as the original", () => {
  expect(actual.limits_files).toEqual(original.limits_files);
  expect(actual.limits_state_files).toEqual(original.limits_state_files);
});

test("the loop detector configuration keeps only values of the original type", () => {
  expect(actual.loop_configuration).toEqual(original.loop_configuration);
});

test("the loop detector gives the same signals and state after every step as the original", () => {
  expect(actual.loop).toEqual(original.loop);
});

test("the loop detector writes the same report files as the original", () => {
  expect(actual.loop_files).toEqual(original.loop_files);
});

test("context size, call digests and project write detection match the original", () => {
  expect(actual.context_sizes).toEqual(original.context_sizes);
  expect(actual.digests).toEqual(original.digests);
  expect(actual.write_project).toEqual(original.write_project);
});
