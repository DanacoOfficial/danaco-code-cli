// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createEngineHooks } from "../../src/hooks/engine-hooks.ts";
import type { HookedCall, HookedOutcome } from "../../src/hooks/engine-hooks.ts";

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

/** Tworzy hooki silnika z osobnym katalogiem sesji i stanu; `bound` przypina sesję od razu. */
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

/** Zwraca funkcję wykonania narzędzia, która zapisuje otrzymane wywołania i zwraca podany wynik. */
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

test("a write with coding defects is refused before the tool runs and the operator gets the banner", async () => {
  const hooks = hooksFor();
  const notices: string[] = [];
  const { calls, execute } = recorder();
  const call = { id: "t1", name: "Write", input: { file_path: "/danaco-nexus/danaco-projects/danaco-code/src/x/a.ts", content: "// krok 3\nexport const a = 1;\n" } };
  const outcome = await hooks.wrapExecute(execute, { notify: (text) => notices.push(text) })(call, SIGNAL);
  expect(outcome.isError).toBe(true);
  expect(outcome.content).toContain("noun-number");
  expect(calls).toHaveLength(0);
  expect(notices).toHaveLength(1);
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

test("the approval hook grants a permission request only in an automatic-grant profile", async () => {
  expect(await hooksFor({}, "danaco-official/session").permissionRequest({ tool: "Write", input: {} })).toEqual({ behavior: "allow", reason: "Granted by a hook." });
  expect(await hooksFor({}, "other/session").permissionRequest({ tool: "Write", input: {} })).toBeUndefined();
});

test("the off value of the hook group switches every Danaco hook off", async () => {
  const hooks = hooksFor({ DANACO_CODE_CLI_HOOK: "off" }, "danaco-official/session");
  expect(await hooks.prompt("hello", SIGNAL)).toEqual({ blocked: false, content: "hello" });
  expect(await hooks.permissionRequest({ tool: "Write", input: {} })).toBeUndefined();
});
