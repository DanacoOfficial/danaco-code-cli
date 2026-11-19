// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy adaptera hooków Danaco: rejestracja programów, tłumaczenie wyników i łańcuch dispatchera.

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { dispatch } from "../../src/hooks/dispatcher.ts";
import { HookRegistry } from "../../src/hooks/registry.ts";
import {
  danacoHookRegistrations,
  decisionFromRun,
  matcherCovers,
  portedPrograms,
  registerDanacoHooks,
  unportedPrograms,
} from "../../src/hooks/danaco/adapter.ts";
import type { DanacoHookRuntime, DanacoPort } from "../../src/hooks/danaco/adapter.ts";
import { DANACO_HOOKS, hookPrograms } from "../../src/hooks/danaco/catalog.ts";
import type { HookRun } from "../../src/hooks/danaco/hook-run.ts";
import { danacoMessages } from "../../src/hooks/danaco/messages-source.ts";
import { HookState } from "../../src/hooks/danaco/state.ts";
import type { HookContext, HookHandler } from "../../src/hooks/types.ts";

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_DATE: "2026-01-01T00:00:00 +0000",
  GIT_COMMITTER_DATE: "2026-01-01T00:00:00 +0000",
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@t",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@t",
};

const CLOCK = { now: () => 1731960000 * 1000, monotonicNow: () => 0, setTimeout: () => () => undefined };

let workspace = "";
let counter = 0;

function runtimeFor(env: Record<string, string> = {}, profile = "other/x", workingDirectory = workspace): DanacoHookRuntime {
  counter += 1;
  const stateDirectory = join(workspace, "hook-state-" + counter);
  mkdirSync(stateDirectory, { recursive: true });
  return {
    messages: danacoMessages(),
    env: { DANACO_SINGLE_TEST_DIR: join(workspace, "test-once-" + counter), ...env },
    clock: CLOCK,
    account: "tester",
    hostName: "host.example",
    workingDirectory,
    profile,
    stateDirectory,
    state: new HookState(stateDirectory),
  };
}

function contextFor(target: HookContext["target"]): HookContext {
  return { target, sessionId: "sesja-1", signal: new AbortController().signal, clock: CLOCK, hardKillOnBudget: false };
}

/** Rejestruje hooki Danaco w nowym rejestrze i uruchamia łańcuch dla zdarzenia. */
async function fire(runtime: DanacoHookRuntime, target: HookContext["target"], payload: Record<string, unknown>) {
  const registry = new HookRegistry();
  registerDanacoHooks(registry, runtime);
  return dispatch(registry.handlersFor(target), { session_id: "sesja-1", ...payload }, contextFor(target));
}

function newRepository(): string {
  counter += 1;
  const repository = join(workspace, "repository-" + counter);
  mkdirSync(repository, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repository], { env: GIT_ENV, stdio: "ignore" });
  writeFileSync(join(repository, "a.py"), "x = 1\n");
  execFileSync("git", ["-C", repository, "add", "."], { env: GIT_ENV, stdio: "ignore" });
  execFileSync("git", ["-C", repository, "commit", "-qm", "a"], { env: GIT_ENV, stdio: "ignore" });
  return repository;
}

beforeAll(() => {
  workspace = mkdtempSync(join(tmpdir(), "danaco-adapter-"));
});

afterAll(() => {
  rmSync(workspace, { recursive: true, force: true });
});

const RUNS: [string, HookRun, unknown][] = [
  ["a run without content gives no decision", { exitCode: 0 }, undefined],
  ["exit code two blocks with the error text as the reason", { exitCode: 2, stderr: "blocked line\n" }, { action: "deny", reason: "blocked line\n" }],
  [
    "a permission decision of deny carries its reason",
    { exitCode: 0, output: { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "no" } } },
    { action: "deny", reason: "no" },
  ],
  [
    "a permission decision of ask is passed on",
    { exitCode: 0, output: { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "ask" } } },
    { action: "ask" },
  ],
  [
    "an allow decision of the permission request event is explicit",
    { exitCode: 0, output: { hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } } } },
    { action: "allow" },
  ],
  [
    "a deny decision of the permission request event keeps its message",
    { exitCode: 0, output: { hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "deny", message: "m" } } } },
    { action: "deny", reason: "m" },
  ],
  ["a block decision becomes a denial with its reason", { exitCode: 0, output: { decision: "block", reason: "keep working" } }, { action: "deny", reason: "keep working" }],
  [
    "additional context goes to the model and the system message to the operator",
    { exitCode: 0, output: { systemMessage: "banner", hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: "rule" } } },
    { context: "rule", notice: "banner" },
  ],
  ["the error text of a failed hook becomes a notice and does not block", { exitCode: 0, stderr: "hook failed" }, { notice: "hook failed" }],
];

test("decisionFromRun translates every shape of a hook result", () => {
  for (const [, run, expected] of RUNS) expect(decisionFromRun(run)).toEqual(expected as never);
});

test("matcherCovers treats an empty, missing and star pattern as all tools and matches names otherwise", () => {
  expect(matcherCovers(null, "Read")).toBe(true);
  expect(matcherCovers("", undefined)).toBe(true);
  expect(matcherCovers("*", "Read")).toBe(true);
  expect(matcherCovers("^(Bash|mcp__Danaco__Bash)$", "Bash")).toBe(true);
  expect(matcherCovers("^(Bash|mcp__Danaco__Bash)$", "Read")).toBe(false);
  expect(matcherCovers("^(Bash)$", undefined)).toBe(false);
});

test("every matcher of the catalog is a valid expression", () => {
  for (const entry of DANACO_HOOKS) expect(() => matcherCovers(entry.matcher, "Bash")).not.toThrow();
});

test("the catalog gives seventeen handlers for the six ported programs", () => {
  const registrations = danacoHookRegistrations(runtimeFor());
  expect(registrations.map((item) => item.target + ":" + item.handler.name)).toEqual([
    "PreToolUse:dcc_rules_single_test_hook:before",
    "PermissionRequest:dcc_permission_autogrant_hook",
    "SessionStart:dcc_lang_policy_hook",
    "SessionStart:dcc_session_hook:SessionStart",
    "SessionStart:dcc_secrets_policy_hook",
    "SubagentStart:dcc_lang_policy_hook",
    "SubagentStart:dcc_session_hook:SubagentStart",
    "SubagentStart:dcc_secrets_policy_hook",
    "UserPromptSubmit:dcc_session_hook:UserPromptSubmit",
    "Stop:dcc_session_hook:Stop",
    "StopFailure:dcc_session_hook:StopFailure",
    "PreCompact:dcc_session_hook:PreCompact",
    "SessionEnd:dcc_session_hook:SessionEnd",
    "CwdChanged:dcc_session_cwd_change_hook",
    "PostToolUse:dcc_lang_policy_hook",
    "PostToolUse:dcc_rules_single_test_hook:after",
    "PostToolUseFailure:dcc_rules_single_test_hook:after-failure",
  ]);
  expect(registrations.every((item) => item.handler.isCore === true)).toBe(true);
});

test("the programs with and without a port together cover the whole catalog", () => {
  expect(portedPrograms()).toHaveLength(6);
  expect(unportedPrograms()).toHaveLength(9);
  expect([...portedPrograms(), ...unportedPrograms()].sort()).toEqual(hookPrograms().sort());
});

test("extra ports register handlers for programs that have no port of their own", () => {
  const port: DanacoPort = () => ({ exitCode: 0, output: { systemMessage: "guard" } });
  const registrations = danacoHookRegistrations(runtimeFor(), new Map([["dcc_guard_hook", port]]));
  expect(registrations.some((item) => item.handler.name === "dcc_guard_hook:tool")).toBe(true);
});

test("a session start adds the language and the secrets rules to the model context", async () => {
  const result = await fire(runtimeFor(), "SessionStart", { hook_event_name: "SessionStart" });
  expect(result.action).toBe("allow");
  expect(result.explicit).toBe(false);
  expect(result.contexts).toHaveLength(2);
  expect(result.contexts[1]).toContain("/etc/danaco/secrets");
});

test("the event name is added to a payload that lacks it", async () => {
  const result = await fire(runtimeFor(), "SubagentStart", {});
  expect(result.contexts).toHaveLength(2);
});

test("a skipped program is not registered", async () => {
  const result = await fire(runtimeFor({ DANACO_SKIPPED_HOOKS: "danaco-secrets-hook" }), "SessionStart", {});
  expect(result.contexts).toHaveLength(1);
});

test("the approval hook grants a permission request explicitly in an automatic-grant profile only", async () => {
  const granted = await fire(runtimeFor({}, "danaco-official/session"), "PermissionRequest", { tool_name: "Write", tool_input: {} });
  expect(granted.action).toBe("allow");
  expect(granted.explicit).toBe(true);
  const left = await fire(runtimeFor({}, "other/session"), "PermissionRequest", { tool_name: "Write", tool_input: {} });
  expect(left.action).toBe("allow");
  expect(left.explicit).toBe(false);
});

test("a directory change gives a notice for the operator and no decision", async () => {
  const result = await fire(runtimeFor(), "CwdChanged", { new_cwd: "/danaco-nexus/x", old_cwd: "/" });
  expect(result.notices).toHaveLength(1);
  expect(result.explicit).toBe(false);
});

test("the single-test hook ignores tools outside its pattern and commands that are not tests", async () => {
  const repository = newRepository();
  const runtime = runtimeFor({}, "other/x", repository);
  const read = await fire(runtime, "PreToolUse", { tool_name: "Read", cwd: repository, tool_input: { command: "pytest" } });
  expect(read.explicit).toBe(false);
  const echo = await fire(runtime, "PreToolUse", { tool_name: "Bash", cwd: repository, tool_input: { command: "echo x" } });
  expect(echo.action).toBe("allow");
  expect(echo.explicit).toBe(false);
});

test("a repeated test run is denied through the dispatcher with the reason and the operator banner", async () => {
  const repository = newRepository();
  const runtime = runtimeFor({}, "other/x", repository);
  const event = { tool_name: "Bash", cwd: repository, tool_input: { command: "pytest -q" }, tool_use_id: "u1" };
  expect((await fire(runtime, "PreToolUse", event)).action).toBe("allow");
  await fire(runtime, "PostToolUse", { ...event, tool_response: { stdout: "ok" } });
  const repeated = await fire(runtime, "PreToolUse", { ...event, tool_use_id: "u2" });
  expect(repeated.action).toBe("deny");
  expect(repeated.explicit).toBe(true);
  expect(repeated.reason).toContain("[DANACO_RESOURCES_NOTICE]");
  expect(repeated.notices).toHaveLength(1);
});

test("unregistering removes every handler added by registerDanacoHooks", () => {
  const registry = new HookRegistry();
  const forget = registerDanacoHooks(registry, runtimeFor());
  expect(registry.handlersFor("SessionStart")).toHaveLength(3);
  forget();
  expect(registry.handlersFor("SessionStart")).toHaveLength(0);
});

test("the handler name carries the program and its argument", () => {
  const handlers: HookHandler[] = danacoHookRegistrations(runtimeFor()).map((item) => item.handler);
  expect(handlers.map((handler) => handler.budgetMs).every((budget) => budget > 0)).toBe(true);
  expect(handlers[0]?.name).toBe("dcc_rules_single_test_hook:before");
});

test("matcherCovers applies a pattern written for the Danaco MCP server to the native tool of the same or renamed name", () => {
  const review = "^(Bash|Monitor|mcp__Danaco__(Bash|PowerShell|ProgramsRun|VmDesignStudioStart))$";
  expect(matcherCovers(review, "ProgramsRun")).toBe(true);
  expect(matcherCovers(review, "PowerShell")).toBe(true);
  expect(matcherCovers(review, "Write")).toBe(false);
  expect(matcherCovers("^(mcp__Danaco__Jobs)$", "Work")).toBe(true);
  expect(matcherCovers("^(Jobs)$", "Work")).toBe(true);
  expect(matcherCovers("^(mcp__Danaco__Jobs)$", "Monitor")).toBe(false);
  expect(matcherCovers("^(mcp__Danaco__.*)$", "Delete")).toBe(true);
  expect(matcherCovers("^(mcp__Danaco__.*)$", "Workflow")).toBe(false);
  expect(matcherCovers("^(mcp__Danaco__.*)$", "mcp__other__tool")).toBe(false);
});

test("every native tool is covered by the program-use pattern of the catalog and by no pattern of a foreign server", () => {
  const record = JSON.parse(readFileSync(join(import.meta.dir, "..", "..", "src", "tools", "native", "IMPORT.json"), "utf8")) as { tools: { name: string }[] };
  const programUse = DANACO_HOOKS.find((entry) => entry.program === "dcc_programs_hook" && entry.event === "PreToolUse")?.matcher ?? null;
  expect(programUse).not.toBeNull();
  expect(record.tools.filter((tool) => !matcherCovers(programUse, tool.name)).map((tool) => tool.name)).toEqual([]);
  expect(record.tools.some((tool) => matcherCovers("^(mcp__danaco-files-mcp__.*)$", tool.name))).toBe(false);
});
