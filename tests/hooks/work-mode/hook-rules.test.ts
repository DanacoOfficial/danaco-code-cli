// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join, relative } from "node:path";
import { flockFileLock } from "../../../src/shared/file-lock.ts";
import * as C from "../../../src/hooks/danaco/work-mode/hook-rules-core.ts";
import * as E from "../../../src/hooks/danaco/work-mode/hook-rules-run.ts";
import * as H from "../../../src/hooks/danaco/work-mode/hook-rules.ts";
import { pythonDumps } from "../../../src/hooks/danaco/work-mode/python-value.ts";
import { FIXTURES, SCRIPTS_DIRECTORY, cases, createBase, expected, noticeDeps, outcome, plain } from "./rules-fixture.ts";

const input = cases("hook-rules-cases.json");
const original = expected("hook-rules-expected.json.gz");
const rules = input.rules;
const events = input.events;
const clock = { now: () => 1763467200500, monotonicNow: () => 1000000, setTimeout: () => () => {} };
let base = "";
const actual: any = {};

function makeDeps(extra: Record<string, string> = {}): C.HookRulesDeps {
  const env = {
    HOME: "/home/cmp",
    TMPDIR: join(base, "tmp"),
    PATH: "/usr/bin:/bin",
    LANG: "C.UTF-8",
    TZ: "UTC",
    DANACO_HOOK_RULES_SERVER: "danaco-nexus",
    DANACO_HOOK_RULES_FILE: join(base, "hr_doc.json"),
    DANACO_HOOK_RULES_TRANSCRIPTS: join(base, "hr_tr", "*", "*", "*.jsonl"),
    ...extra,
  };
  return {
    rules: { notice: noticeDeps(), env, codeDirectory: join(SCRIPTS_DIRECTORY, ".."), hostname: hostname() },
    clock,
    pid: 4242,
    lock: flockFileLock,
    scriptsDirectory: SCRIPTS_DIRECTORY,
    startedAt: 1000,
    effectiveUid: 1000,
    userName: () => "danaco-official",
  };
}

function stateFiles(directory: string): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (name !== ".lock") {
        const text = readFileSync(path, "utf8");
        const key = relative(directory, path);
        result[key] = name.endsWith(".jsonl") ? text.split("\n").filter((line) => line).map((line) => JSON.parse(line)) : name.endsWith(".json") ? JSON.parse(text) : text;
      }
    }
  };
  walk(directory);
  return result;
}

function resultDict(result: E.RuleResult): Record<string, unknown> {
  return { decision: result.decision, reason: result.reason, rule: result.decidingRule, contexts: result.contexts, messages: result.messages, hits: result.hits, error: result.error, input_set: result.inputSet };
}

beforeAll(() => {
  ({ base } = createBase());
  writeFileSync(join(base, "hr_doc.json"), JSON.stringify({ format: 1, rules }));
  mkdirSync(join(base, "hr_tr", "one", "sub"), { recursive: true });
  const commands = ["rm -rf /tmp/x", "echo hi", "git push origin main", "ls", "sudo ls", "wget http://x"];
  const lines: unknown[] = commands.map((command, index) => ({
    timestamp: `2025-11-18T11:00:0${index}Z`,
    type: "assistant",
    sessionId: `s${index}`,
    cwd: "/tmp",
    message: { content: [{ type: "tool_use", name: "Bash", input: { command } }] },
  }));
  lines.push({ timestamp: "2025-11-18T11:05:00Z", type: "user", sessionId: "su", message: { content: "deploy please" } });
  lines.push({ timestamp: "2020-01-01T00:00:00Z", type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command: "rm old" } }] } });
  lines.push({ timestamp: "2025-11-18T11:06:00Z", isSidechain: true, type: "assistant", sessionId: "sc", message: { content: [{ type: "tool_use", name: "Bash", input: { command: "rm side" } }] } });
  writeFileSync(join(base, "hr_tr", "one", "sub", "a.jsonl"), lines.map((line) => JSON.stringify(line) + "\n").join("") + "not json\n");

  const deps = makeDeps();
  const run = (call: () => unknown) => outcome(base, call);
  actual.validate = input.validate_docs.map((doc: any) => run(() => C.validate(deps, doc)));
  actual.validate_real = run(() => C.validate(deps, JSON.parse(readFileSync(join(FIXTURES, "hook-rules-real.json"), "utf8"))));
  actual.attempt = input.attempts.map((a: number[]) => run(() => H.attempt(deps, { rule: rules[a[0] as number], event: events[a[1] as number] })));
  actual.attempt_account = run(() => H.attempt(deps, { rule: rules[0], event: { ...events[0], account: "other", place: "p1", agent: "subagent" } }));
  actual.attempt_by_id = run(() => H.attempt(deps, { rule_id: "r-rm", event: events[0] }));
  actual.attempt_missing = run(() => H.attempt(deps, { rule_id: "none", event: events[0] }));

  const states = join(base, "hr_state");
  const sequences: Record<string, unknown> = {};
  const variants: Record<string, E.EvaluateOptions> = {
    main: {},
    agent: { agent: true },
    unlocked: { unlocked: () => true },
    locked: { unlocked: () => false },
    modes: { modes: { bash: true } },
  };
  for (const [name, options] of Object.entries(variants)) {
    const directory = join(states, name);
    mkdirSync(directory, { recursive: true });
    const local = makeDeps({ DANACO_HOOK_RULES_STATE: directory });
    const state = new E.RuleState(local, directory);
    const results = events.map((event: any) => run(() => resultDict(E.evaluateRules(local, event, { document: { format: 1, rules }, state, ...options }))));
    const remembered = events.slice(-6).map((event: any) => run(() => E.rememberCommands(local, event, { format: 1, rules }, state)));
    sequences[name] = { results, remember: remembered, state: plain(stateFiles(directory), base) };
  }
  actual.sequences = sequences;

  const afterDirectory = join(states, "after");
  mkdirSync(afterDirectory, { recursive: true });
  const afterDeps = makeDeps({ DANACO_HOOK_RULES_STATE: afterDirectory });
  actual.after_hook = [];
  for (const event of events) {
    const outputs = [
      "",
      pythonDumps({ systemMessage: "stale", hookSpecificOutput: { hookEventName: event.hook_event_name, permissionDecision: "ask", permissionDecisionReason: "orig" } }, false, true),
      pythonDumps({ decision: "block", reason: "x" }, false, true),
      "[1]",
      "bogus",
    ];
    for (const output of outputs) actual.after_hook.push(run(() => E.afterHook(afterDeps, event, output)));
  }
  actual.after_state = plain(stateFiles(afterDirectory), base);

  actual.combine = [];
  for (const decision of [null, "deny", "ask"]) {
    for (const event of events.slice(-8)) {
      const result = new E.RuleResult();
      result.decision = decision;
      result.reason = "powod";
      result.contexts = ["ctx1", "ctx2"];
      result.messages = ["msg"];
      result.inputSet = { run_in_background: true };
      const output = () => ({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "ask", updatedInput: { command: "x" } }, systemMessage: "s" });
      actual.combine.push(run(() => E.combine(event, output(), result)));
      actual.combine.push(run(() => E.combine(event, {}, result)));
    }
  }

  actual.replay = [0, 1, 14, 15, 17].map((index) => run(() => H.replay(deps, { rule: rules[index], hours: 24 * 3650 })));
  actual.replay.push(run(() => H.replay(deps, { rule: rules[0], hours: 24 * 3650, limits: { hits: 1, files: 1 } })));
  actual.replay_bad = run(() => H.replay(deps, { rule: "x" }));

  const payloads: unknown[] = [
    { document: { format: 1, rules: rules.slice(0, 3) } },
    { document: { format: 1, rules } },
    { rule: rules[0], event: events[0] },
    { rule: rules[0], hours: 24 * 3650 },
    { rule: "bad" },
    [1, 2],
  ];
  const files = payloads.map((payload, index) => {
    const path = join(base, `hr_input_${index}.json`);
    writeFileSync(path, JSON.stringify(payload));
    return path;
  });
  const docPath = join(base, "hr_doc.json");
  const argvs: string[][] = [
    ["hook_rules.py"],
    ["hook_rules.py", "bogus"],
    ["hook_rules.py", "validate", "--input", files[0] as string],
    ["hook_rules.py", "validate", "--input", files[1] as string],
    ["hook_rules.py", "validate", docPath],
    ["hook_rules.py", "validate", "--input", files[5] as string],
    ["hook_rules.py", "trial", "--input", files[2] as string],
    ["hook_rules.py", "trial"],
    ["hook_rules.py", "replay", "--input", files[3] as string],
    ["hook_rules.py", "replay", "--input", files[4] as string],
    ["hook_rules.py", "validate", join(base, "missing.json")],
  ];
  actual.cli = argvs.map((argv) => {
    let code: number | null = null;
    let error: string | null = null;
    let text = "";
    try {
      const result = H.main(deps, argv);
      code = result.exitCode;
      text = result.stdout;
    } catch (failure) {
      error = (failure as Error).name;
    }
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }
    return plain({ argv: argv.map((item) => item.replaceAll(base, "<B>")), code, error, out: parsed }, base);
  });

  const hookDirectory = join(states, "hook");
  mkdirSync(hookDirectory, { recursive: true });
  const hookDeps = makeDeps({ DANACO_HOOK_RULES_STATE: hookDirectory });
  actual.hook_mode = events.slice(-10).map((event: any) => {
    const result = H.hookMode(hookDeps, JSON.stringify(event));
    return { code: result.exitCode, out: result.stdout };
  });
});

afterAll(() => rmSync(base, { recursive: true, force: true }));

const OWN_ERRORS = new Set(["PythonRegexError", "PatternError"]);

/** Zastępuje nazwę wyjątku wyrażenia regularnego i jego opis, które z konieczności różnią się między implementacjami wyrażeń. */
function comparable(value: any): any {
  if (Array.isArray(value)) return value.map(comparable);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, key === "e" && OWN_ERRORS.has(item as string) ? "RegexError" : comparable(item)]));
  }
  if (typeof value === "string") return value.replace(/(Wyrażenie regularne jest niepoprawne|Regular expression is invalid): .*$/gm, "$1: <opis>");
  return value;
}

test("document validation reports the same errors and warnings as the original", () => {
  expect(comparable(actual.validate)).toEqual(comparable(original.validate));
  expect(comparable(actual.validate_real)).toEqual(comparable(original.validate_real));
});

test("trial results for every sample rule and event match the original", () => {
  expect(comparable(actual.attempt)).toEqual(comparable(original.attempt));
  expect(actual.attempt_account).toEqual(original.attempt_account);
  expect(actual.attempt_by_id).toEqual(original.attempt_by_id);
  expect(actual.attempt_missing).toEqual(original.attempt_missing);
});

for (const name of ["main", "agent", "unlocked", "locked", "modes"]) {
  test(`evaluating all sample events in the ${name} variant gives the same decisions, journal and counters as the original`, () => {
    expect(comparable(actual.sequences[name])).toEqual(comparable(original.sequences[name]));
  });
}

test("hook output after the rules matches the original for every sample event and stored output", () => {
  expect(actual.after_hook).toEqual(original.after_hook);
  expect(actual.after_state).toEqual(original.after_state);
});

test("merging a rules result into the output of the fixed rules matches the original", () => {
  expect(actual.combine).toEqual(original.combine);
});

test("replaying transcripts for several rules matches the original", () => {
  expect(actual.replay).toEqual(original.replay);
  expect(actual.replay_bad).toEqual(original.replay_bad);
});

test("the command line modes print the same documents and exit codes as the original", () => {
  expect(comparable(actual.cli)).toEqual(comparable(original.cli));
});

test("the hook mode prints the same output for the last sample events as the original", () => {
  expect(actual.hook_mode).toEqual(original.hook_mode);
});
