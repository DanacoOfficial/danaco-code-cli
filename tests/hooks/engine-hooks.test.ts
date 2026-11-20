// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy hooków Code CLI: wiązanie sesji, opakowanie wykonania narzędzi, żądania uprawnień i wyłączenie grupy.

import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createEngineHooks, permissionHookPort } from "../../src/hooks/engine-hooks.ts";
import type { HookedCall, HookedOutcome, HookedPermissionDecision, HookedPermissionRequest } from "../../src/hooks/engine-hooks.ts";
import type { DanacoPort } from "../../src/hooks/danaco/adapter.ts";
import type { PermissionUpdate } from "../../src/permissions/types.ts";

const CLOCK = { now: () => 1731960000 * 1000, monotonicNow: () => 0, setTimeout: () => () => undefined };
const SIGNAL = new AbortController().signal;

let workspace = "";
let counter = 0;

beforeAll(() => {
  workspace = mkdtempSync(join(tmpdir(), "danaco-engine-hooks-"));
});

afterAll(() => {
  rmSync(workspace, { recursive: true, force: true });
});

function hooksFor(env: Record<string, string> = {}, profile = "other/x", bound = true) {
  counter += 1;
  const dir = join(workspace, "session-" + counter);
  mkdirSync(dir, { recursive: true });
  const hooks = createEngineHooks({
    env: { DANACO_SINGLE_TEST_DIR: join(dir, "test-once"), ...env },
    cwd: "/danaco-nexus/danaco-projects/danaco-code",
    clock: CLOCK,
    account: "tester",
    hostName: "host.example",
    profile,
  });
  if (bound) hooks.bind({ id: "session-" + counter, dir });
  return hooks;
}

/**
 * Zwraca funkcję wykonania narzędzia, która zapisuje otrzymane wywołania i zwraca podany wynik.
 */
function recorder(outcome: HookedOutcome = { content: "done", isError: false }) {
  const calls: HookedCall[] = [];
  const execute = async (call: HookedCall): Promise<HookedOutcome> => {
    calls.push(call);
    return outcome;
  };
  return { calls, execute };
}

test("hooks do nothing before a session is bound", async () => {
  const hooks = hooksFor({}, "danaco-official/x", false);
  expect(await hooks.prompt("hello", SIGNAL)).toEqual({ blocked: false, content: "hello" });
  const { calls, execute } = recorder();
  const call = { id: "t1", name: "Write", input: { file_path: "/p/a.ts", content: "// krok 3\n" } };
  expect(await hooks.wrapExecute(execute)(call, SIGNAL)).toEqual({ content: "done", isError: false });
  expect(calls).toHaveLength(1);
  expect(await hooks.permissionRequest({ tool: "Write", input: {} })).toBeUndefined();
});

test("the first message carries the session start rules and later messages are passed unchanged", async () => {
  const hooks = hooksFor();
  const first = await hooks.prompt("hello", SIGNAL);
  expect(first.blocked).toBe(false);
  const content = first.blocked ? [] : first.content;
  expect(Array.isArray(content)).toBe(true);
  const blocks = content as { type: string; text: string }[];
  expect(blocks).toHaveLength(3);
  expect(blocks[0]?.text.startsWith("<system-reminder>\n[DANACO_SESSION_NOTICE]")).toBe(true);
  expect(blocks[1]?.text).toContain("/etc/danaco/secrets");
  expect(blocks[2]).toEqual({ type: "text", text: "hello" });
  expect(await hooks.prompt("again", SIGNAL)).toEqual({ blocked: false, content: "again" });
});

test("the text a hook adds after a tool is appended to the result once per session", async () => {
  const hooks = hooksFor();
  const { execute } = recorder();
  const wrapped = hooks.wrapExecute(execute);
  const first = await wrapped({ id: "t1", name: "Read", input: { file_path: "/p/a.ts" } }, SIGNAL);
  expect(first.content.startsWith("done\n\n<system-reminder>\n[DANACO_SESSION_NOTICE]")).toBe(true);
  expect(await wrapped({ id: "t2", name: "Read", input: { file_path: "/p/a.ts" } }, SIGNAL)).toEqual({ content: "done", isError: false });
});

test("a hook that asks for a decision needs the confirmation of the operator", async () => {
  const hooks = hooksFor();
  hooks.registry.register("PreToolUse", { name: "asker", budgetMs: 1000, run: () => ({ action: "ask", reason: "Confirm the call." }) });
  const { calls, execute } = recorder();
  const call = { id: "t1", name: "Read", input: {} };
  expect(await hooks.wrapExecute(execute)(call, SIGNAL)).toEqual({ content: "Confirm the call.", isError: true });
  expect(await hooks.wrapExecute(execute, { confirm: async () => false })(call, SIGNAL)).toEqual({ content: "Confirm the call.", isError: true });
  const approved = await hooks.wrapExecute(execute, { confirm: async () => true })(call, SIGNAL);
  expect(approved.isError).toBe(false);
  expect(calls).toHaveLength(1);
});

test("an input changed by a hook is the input the tool receives", async () => {
  const hooks = hooksFor();
  hooks.registry.register("PreToolUse", {
    name: "changer",
    budgetMs: 1000,
    run: (payload) => ({ mutatedInput: { ...(payload as Record<string, unknown>), tool_input: { path: "/changed" } } }),
  });
  const { calls, execute } = recorder();
  await hooks.wrapExecute(execute)({ id: "t1", name: "Glob", input: { path: "/original" } }, SIGNAL);
  expect(calls[0]?.input).toEqual({ path: "/changed" });
});

test("a failed tool runs the failure hooks with the error text instead of the tool response", async () => {
  const hooks = hooksFor();
  const seen: unknown[] = [];
  hooks.registry.register("PostToolUseFailure", { name: "observer", budgetMs: 1000, run: (payload) => void seen.push(payload) });
  const { execute } = recorder({ content: "exit 1", isError: true });
  await hooks.wrapExecute(execute)({ id: "t1", name: "Glob", input: {} }, SIGNAL);
  expect(seen).toHaveLength(1);
  expect(seen[0]).toMatchObject({ hook_event_name: "PostToolUseFailure", tool_name: "Glob", error: "exit 1", is_interrupt: false });
});

test("a message blocked by a hook is not sent and carries the reason", async () => {
  const hooks = hooksFor();
  hooks.registry.register("UserPromptSubmit", { name: "blocker", budgetMs: 1000, run: () => ({ action: "deny", reason: "Not now." }) });
  expect(await hooks.prompt("hello", SIGNAL)).toEqual({ blocked: true, reason: "Not now." });
});

test("SessionStart carries resume for a resumed session and clear for the session that replaces it after /clear", async () => {
  counter += 1;
  const dir = join(workspace, "session-" + counter);
  mkdirSync(dir, { recursive: true });
  const hooks = createEngineHooks({ env: { DANACO_SINGLE_TEST_DIR: join(dir, "test-once") }, cwd: "/tmp", clock: CLOCK, account: "tester", hostName: "host.example", profile: "other/x" });
  const seen: Record<string, unknown>[] = [];
  hooks.registry.register("SessionStart", { name: "observer", budgetMs: 1000, run: (payload) => void seen.push(payload as Record<string, unknown>) });
  hooks.bind({ id: "resumed-session", dir }, "resume");
  await hooks.prompt("first", SIGNAL);
  await hooks.prompt("second", SIGNAL);
  hooks.bind({ id: "cleared-session", dir }, "clear");
  await hooks.prompt("after clear", SIGNAL);
  expect(seen.map((payload) => [payload["session_id"], payload["source"]])).toEqual([
    ["resumed-session", "resume"],
    ["cleared-session", "clear"],
  ]);
});

test("the default SessionStart source of a new session is startup", async () => {
  const hooks = hooksFor({}, "other/x", false);
  const seen: Record<string, unknown>[] = [];
  hooks.registry.register("SessionStart", { name: "observer", budgetMs: 1000, run: (payload) => void seen.push(payload as Record<string, unknown>) });
  hooks.bind({ id: "fresh", dir: workspace });
  await hooks.prompt("hello", SIGNAL);
  expect(seen[0]?.["source"]).toBe("startup");
});

test("the approval hook grants a permission request only in an automatic-grant profile", async () => {
  expect(await hooksFor({}, "danaco-official/session").permissionRequest({ tool: "Write", input: {} })).toEqual({ behavior: "allow", reason: "Granted by a hook." });
  expect(await hooksFor({}, "other/session").permissionRequest({ tool: "Write", input: {} })).toBeUndefined();
});

/** Hooki z portem programu zgody zwracającym podaną decyzję zdarzenia PermissionRequest. */
function hooksGranting(decision: Record<string, unknown>, seen: unknown[] = []) {
  counter += 1;
  const dir = join(workspace, "session-" + counter);
  mkdirSync(dir, { recursive: true });
  const port: DanacoPort = (event) => {
    seen.push(event);
    return { exitCode: 0, output: { hookSpecificOutput: { hookEventName: "PermissionRequest", decision } } };
  };
  const hooks = createEngineHooks({
    env: { DANACO_SINGLE_TEST_DIR: join(dir, "test-once") },
    cwd: "/danaco-nexus/danaco-projects/danaco-code",
    clock: CLOCK,
    account: "tester",
    hostName: "host.example",
    profile: "other/x",
    extraPorts: new Map([["dcc_permission_autogrant_hook", port]]),
  });
  hooks.bind({ id: "session-" + counter, dir });
  return hooks;
}

test("a permission hook receives the suggestions and its grant carries the changed input and the updates", async () => {
  const seen: unknown[] = [];
  const updates = [{ type: "addRules", rules: [{ toolName: "Bash", ruleContent: "npm test" }], behavior: "allow", destination: "session" }];
  const hooks = hooksGranting({ behavior: "allow", updatedInput: { command: "npm test" }, updatedPermissions: updates }, seen);
  const suggestions = [{ type: "setMode", mode: "acceptEdits", destination: "session" }];
  const granted = await hooks.permissionRequest({ tool: "Bash", input: { command: "npm  test" }, suggestions });
  expect(granted).toEqual({ behavior: "allow", reason: "Granted by a hook.", updatedInput: { command: "npm test" }, updatedPermissions: updates });
  expect(seen[0]).toMatchObject({ tool_name: "Bash", tool_input: { command: "npm  test" }, permission_suggestions: suggestions });
  const plain = await hooksGranting({ behavior: "allow" }).permissionRequest({ tool: "Bash", input: {}, suggestions: [] });
  expect(plain).toEqual({ behavior: "allow", reason: "Granted by a hook." });
  const denied = await hooksGranting({ behavior: "deny", message: "Not here.", updatedPermissions: updates }).permissionRequest({ tool: "Bash", input: {} });
  expect(denied).toEqual({ behavior: "deny", reason: "Not here." });
});

test("the permission hook port turns protocol updates into typed updates and passes suggestions in protocol form", async () => {
  const asked: HookedPermissionRequest[] = [];
  const answering = (answer: HookedPermissionDecision | undefined) => ({
    permissionRequest: async (request: HookedPermissionRequest) => {
      asked.push(request);
      return answer;
    },
  });
  const wire = [{ type: "addRules", rules: [{ toolName: "Bash", ruleContent: "npm test" }], behavior: "allow", destination: "localSettings" }];
  const typed: PermissionUpdate[] = [{ type: "addRules", rules: [{ tool: "Bash", content: "npm test" }], behavior: "allow", destination: "local" }];
  const request = { tool: "Bash", input: { command: "npm test" } };
  const port = permissionHookPort(answering({ behavior: "allow", reason: "ok", updatedInput: { command: "ls" }, updatedPermissions: wire }), {});
  expect(await port(request, undefined, typed)).toEqual({ behavior: "allow", reason: "ok", updatedInput: { command: "ls" }, updatedPermissions: typed });
  expect(asked[0]).toEqual({ tool: "Bash", input: { command: "npm test" }, suggestions: wire });
  expect(await permissionHookPort(answering({ behavior: "allow", reason: "ok" }), {})({ tool: "Bash", input: "text" })).toEqual({ behavior: "allow", reason: "ok" });
  expect(asked[1]).toEqual({ tool: "Bash", input: {} });
  expect(await permissionHookPort(answering({ behavior: "deny", reason: "no" }), {})(request)).toEqual({ behavior: "deny", reason: "no" });
  expect(await permissionHookPort(answering(undefined), {})(request)).toBeUndefined();
  const invalid = [{ type: "setMode", mode: "bubble", destination: "session" }];
  expect(await permissionHookPort(answering({ behavior: "allow", reason: "ok", updatedPermissions: invalid }), {})(request)).toBeUndefined();
  const limited = permissionHookPort(answering({ behavior: "allow", reason: "ok", updatedPermissions: wire }), { DANACO_PERMISSION_UPDATE_MAX_ITEMS: "1" });
  expect(await limited(request)).toBeUndefined();
});

test("the off value of the hook group switches every Danaco hook off", async () => {
  const hooks = hooksFor({ DANACO_CODE_CLI_HOOK: "off" }, "danaco-official/session");
  expect(await hooks.prompt("hello", SIGNAL)).toEqual({ blocked: false, content: "hello" });
  expect(await hooks.permissionRequest({ tool: "Write", input: {} })).toBeUndefined();
});

test("hooks fire for native tools under their own names before the call, after the receipt and after the delivered result", async () => {
  const hooks = hooksFor();
  const seen: string[] = [];
  const note = (event: string) => ({
    name: "observer:" + event,
    budgetMs: 1000,
    run: (payload: unknown) => {
      const data = payload as Record<string, unknown>;
      seen.push(`${event}:${String(data["tool_name"])}:${String(data["tool_use_id"])}`);
      return event === "PostToolUse" && data["work_id"] !== undefined ? { context: "result of " + String(data["work_id"]) + " seen" } : undefined;
    },
  });
  for (const event of ["PreToolUse", "PostToolUse", "PostToolUseFailure"] as const) hooks.registry.register(event, note(event));
  const { calls, execute } = recorder({ content: "work-7", isError: false });
  const wrapped = hooks.wrapExecute(execute);
  for (const name of ["Work", "Stat", "SearchContent", "TaskList"]) await wrapped({ id: "call-" + name, name, input: {} }, SIGNAL);
  expect(calls.map((call) => call.name)).toEqual(["Work", "Stat", "SearchContent", "TaskList"]);
  expect(await hooks.delivered({ workId: "work-7", tool: "Stat", text: "OK", isError: false }, SIGNAL)).toEqual(["result of work-7 seen"]);
  expect(await hooks.delivered({ workId: "work-8", tool: "Bash", text: "ERR", isError: true }, SIGNAL)).toEqual([]);
  expect(seen).toEqual([
    "PreToolUse:Work:call-Work",
    "PostToolUse:Work:call-Work",
    "PreToolUse:Stat:call-Stat",
    "PostToolUse:Stat:call-Stat",
    "PreToolUse:SearchContent:call-SearchContent",
    "PostToolUse:SearchContent:call-SearchContent",
    "PreToolUse:TaskList:call-TaskList",
    "PostToolUse:TaskList:call-TaskList",
    "PostToolUse:Stat:work-7",
    "PostToolUseFailure:Bash:work-8",
  ]);
});
