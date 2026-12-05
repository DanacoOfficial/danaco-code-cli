// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/hooks/engine-hooks.test.ts
// Responsibility:   Testy hooków pętli Code CLI: hooki użytkownika wczytane z plików ustawień działają na zdarzeniach sesji, narzędzi i zgody. Wykonanie poleceń hooków podstawia test, więc nie powstaje żaden proces.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { createEngineHooks, permissionHookPort } from "@danaco-code-cli/engine/hooks/engine-hooks.ts";
import type { HookedCall, HookedOutcome, HookedPermissionDecision, HookedPermissionRequest } from "@danaco-code-cli/engine/hooks/engine-hooks.ts";
import type { CommandRequest, CommandResult } from "@danaco-code-cli/engine/hooks/user-hooks.ts";
import type { PermissionUpdate } from "@danaco-code-cli/engine/permissions/types.ts";

const CLOCK = { now: () => 1731960000 * 1000, monotonicNow: () => 0, setTimeout: () => () => undefined };
const SIGNAL = new AbortController().signal;
const USER_SETTINGS = "/config/danaco.settings.json";

/** Funkcja zwraca wynik polecenia hooka: kod wyjścia, wyjście standardowe i wyjście błędów. */
function result(exitCode: number, stdout = "", stderr = ""): CommandResult {
  return { exitCode, stdout, stderr, timedOut: false };
}

interface Harness {
  hooks: ReturnType<typeof createEngineHooks>;
  requests: CommandRequest[];
}

/**
 * Funkcja tworzy hooki z jednym plikiem ustawień użytkownika. Polecenie hooka o danym tekście zwraca
 * wynik z podanej tabeli, a każde wywołanie jest zapisywane w kolejności.
 */
function harness(settings: unknown, outputs: Record<string, CommandResult>, env: Record<string, string> = {}, bound = true): Harness {
  const requests: CommandRequest[] = [];
  const hooks = createEngineHooks({
    env,
    cwd: "/project",
    clock: CLOCK,
    configurationDirectory: "/config",
    readSettings: (path) => (path === USER_SETTINGS ? JSON.stringify(settings) : undefined),
    runCommand: async (request) => {
      requests.push(request);
      return outputs[request.command] ?? result(0);
    },
  });
  if (bound) hooks.bind({ id: "session-1", dir: "/session" });
  return { hooks, requests };
}

function command(event: string, text: string, matcher?: string): Record<string, unknown> {
  return { [event]: [{ ...(matcher === undefined ? {} : { matcher }), hooks: [{ type: "command", command: text }] }] };
}

/** Funkcja zwraca funkcję wykonania narzędzia, która zapisuje otrzymane wywołania i zwraca podany wynik. */
function recorder(outcome: HookedOutcome = { content: "done", isError: false }) {
  const calls: HookedCall[] = [];
  const execute = async (call: HookedCall): Promise<HookedOutcome> => {
    calls.push(call);
    return outcome;
  };
  return { calls, execute };
}

test("hooks do nothing before a session is bound", async () => {
  const { hooks, requests } = harness({ hooks: command("UserPromptSubmit", "prompt-hook") }, {}, {}, false);
  expect(await hooks.prompt("hello", SIGNAL)).toEqual({ blocked: false, content: "hello" });
  expect(await hooks.permissionRequest({ tool: "Write", input: {} })).toBeUndefined();
  expect(requests).toEqual([]);
});

test("the first message carries the session start text and later messages are passed unchanged", async () => {
  const { hooks, requests } = harness(
    { hooks: { ...command("SessionStart", "start-hook"), ...command("UserPromptSubmit", "prompt-hook") } },
    { "start-hook": result(0, JSON.stringify({ hookSpecificOutput: { additionalContext: "Regulamin projektu." } })) },
  );
  const first = await hooks.prompt("hello", SIGNAL);
  expect(first).toEqual({ blocked: false, content: [{ type: "text", text: "<system-reminder>\nRegulamin projektu.\n</system-reminder>" }, { type: "text", text: "hello" }] });
  expect(await hooks.prompt("again", SIGNAL)).toEqual({ blocked: false, content: "again" });
  expect(requests.map((request) => request.command)).toEqual(["start-hook", "prompt-hook", "prompt-hook"]);
  const payload = JSON.parse(requests[0]?.input ?? "{}") as Record<string, unknown>;
  expect(payload).toMatchObject({ session_id: "session-1", cwd: "/project", hook_event_name: "SessionStart", source: "startup" });
  expect(requests[0]?.env["DANACO_PROJECT_DIR"]).toBe("/project");
  expect(requests[0]?.cwd).toBe("/project");
});

test("the text a hook adds after a tool is appended to the result", async () => {
  const { hooks } = harness({ hooks: command("PostToolUse", "after-hook") }, { "after-hook": result(0, JSON.stringify({ hookSpecificOutput: { additionalContext: "Uwaga po narzędziu." } })) });
  const { execute } = recorder();
  const outcome = await hooks.wrapExecute(execute)({ id: "c1", name: "Bash", input: { command: "ls" } }, SIGNAL);
  expect(outcome).toEqual({ content: "done\n\n<system-reminder>\nUwaga po narzędziu.\n</system-reminder>", isError: false });
});

test("a hook that asks for a decision needs the confirmation of the operator", async () => {
  const ask = result(0, JSON.stringify({ hookSpecificOutput: { permissionDecision: "ask", permissionDecisionReason: "Potwierdź zapis." } }));
  const { hooks } = harness({ hooks: command("PreToolUse", "ask-hook", "Write") }, { "ask-hook": ask });
  const first = recorder();
  const refused = await hooks.wrapExecute(first.execute)({ id: "c1", name: "Write", input: {} }, SIGNAL);
  expect(refused).toEqual({ content: "Potwierdź zapis.", isError: true });
  expect(first.calls).toEqual([]);
  const second = recorder();
  const confirmed = await hooks.wrapExecute(second.execute, { confirm: async () => true })({ id: "c2", name: "Write", input: {} }, SIGNAL);
  expect(confirmed.isError).toBe(false);
  expect(second.calls).toHaveLength(1);
});

test("a matcher limits a hook to the tools it names and a star covers all of them", async () => {
  const deny = result(2, "", "Bash zablokowany.");
  const { hooks, requests } = harness({ hooks: { ...command("PreToolUse", "deny-hook", "Bash|Edit"), ...command("PostToolUse", "all-hook", "*") } }, { "deny-hook": deny });
  const { calls, execute } = recorder();
  const wrapped = hooks.wrapExecute(execute);
  expect(await wrapped({ id: "c1", name: "Bash", input: {} }, SIGNAL)).toEqual({ content: "Bash zablokowany.", isError: true });
  expect((await wrapped({ id: "c2", name: "Read", input: {} }, SIGNAL)).isError).toBe(false);
  expect(calls.map((call) => call.name)).toEqual(["Read"]);
  expect(requests.map((request) => request.command)).toEqual(["deny-hook", "all-hook"]);
});

test("an input changed by a hook is the input the tool receives", async () => {
  const rewrite = result(0, JSON.stringify({ hookSpecificOutput: { updatedInput: { command: "ls -la" } } }));
  const { hooks } = harness({ hooks: command("PreToolUse", "rewrite-hook", "Bash") }, { "rewrite-hook": rewrite });
  const { calls, execute } = recorder();
  await hooks.wrapExecute(execute)({ id: "c1", name: "Bash", input: { command: "ls" } }, SIGNAL);
  expect(calls[0]?.input).toEqual({ command: "ls -la" });
});

test("a failed tool runs the failure hooks with the error text instead of the tool response", async () => {
  const { hooks, requests } = harness({ hooks: { ...command("PostToolUse", "ok-hook"), ...command("PostToolUseFailure", "failure-hook") } }, {});
  const { execute } = recorder({ content: "boom", isError: true });
  await hooks.wrapExecute(execute)({ id: "c1", name: "Bash", input: {} }, SIGNAL);
  expect(requests.map((request) => request.command)).toEqual(["failure-hook"]);
  expect(JSON.parse(requests[0]?.input ?? "{}")).toMatchObject({ hook_event_name: "PostToolUseFailure", error: "boom", tool_use_id: "c1" });
});

test("a message blocked by a hook is not sent and carries the reason", async () => {
  const { hooks } = harness({ hooks: command("UserPromptSubmit", "block-hook") }, { "block-hook": result(2, "", "Wiadomość odrzucona.") });
  expect(await hooks.prompt("hello", SIGNAL)).toEqual({ blocked: true, reason: "Wiadomość odrzucona." });
});

test("SessionStart carries resume for a resumed session and clear for the session that replaces it after /clear", async () => {
  const { hooks, requests } = harness({ hooks: command("SessionStart", "start-hook") }, {}, {}, false);
  hooks.bind({ id: "session-1", dir: "/session" }, "resume");
  await hooks.prompt("hello", SIGNAL);
  hooks.bind({ id: "session-2", dir: "/session-2" }, "clear");
  await hooks.prompt("hello", SIGNAL);
  const sources = requests.map((request) => (JSON.parse(request.input) as Record<string, unknown>)["source"]);
  expect(sources).toEqual(["resume", "clear"]);
});

test("the default SessionStart source of a new session is startup", async () => {
  const { hooks, requests } = harness({ hooks: command("SessionStart", "start-hook") }, {});
  await hooks.prompt("hello", SIGNAL);
  expect((JSON.parse(requests[0]?.input ?? "{}") as Record<string, unknown>)["source"]).toBe("startup");
});

test("a hook of the permission request grants or denies and carries the changed input and the updates", async () => {
  const updates = [{ type: "addRules", rules: [{ toolName: "Bash", ruleContent: "npm test" }], behavior: "allow", destination: "session" }];
  const grant = result(0, JSON.stringify({ hookSpecificOutput: { decision: { behavior: "allow", updatedInput: { command: "npm test" }, updatedPermissions: updates } } }));
  const { hooks, requests } = harness({ hooks: command("PermissionRequest", "grant-hook") }, { "grant-hook": grant });
  const suggestions = [{ type: "setMode", mode: "acceptEdits", destination: "session" }];
  const granted = await hooks.permissionRequest({ tool: "Bash", input: { command: "npm  test" }, suggestions });
  expect(granted).toEqual({ behavior: "allow", reason: "Granted by a hook.", updatedInput: { command: "npm test" }, updatedPermissions: updates });
  expect(JSON.parse(requests[0]?.input ?? "{}")).toMatchObject({ tool_name: "Bash", permission_suggestions: suggestions });
  const deny = result(0, JSON.stringify({ hookSpecificOutput: { decision: { behavior: "deny", message: "Not here." } } }));
  const denied = await harness({ hooks: command("PermissionRequest", "deny-hook") }, { "deny-hook": deny }).hooks.permissionRequest({ tool: "Bash", input: {} });
  expect(denied).toEqual({ behavior: "deny", reason: "Not here." });
  expect(await harness({ hooks: command("PermissionRequest", "silent-hook") }, {}).hooks.permissionRequest({ tool: "Bash", input: {} })).toBeUndefined();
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
  const limited = permissionHookPort(answering({ behavior: "allow", reason: "ok", updatedPermissions: wire }), { DANACO_CODE_CLI_PERMISSION_UPDATE_MAX_ITEMS: "1" });
  expect(await limited(request)).toBeUndefined();
});

test("the off value of the hook group switches every user hook off", async () => {
  const { hooks, requests } = harness({ hooks: { ...command("UserPromptSubmit", "prompt-hook"), ...command("PermissionRequest", "grant-hook") } }, {}, { DANACO_CODE_CLI_HOOK: "off" });
  expect(await hooks.prompt("hello", SIGNAL)).toEqual({ blocked: false, content: "hello" });
  expect(await hooks.permissionRequest({ tool: "Write", input: {} })).toBeUndefined();
  expect(requests).toEqual([]);
});

test("a settings entry with an unknown event is reported at the start of the session and does not stop the others", async () => {
  const notices: string[] = [];
  const { hooks, requests } = harness({ hooks: { NieznaneZdarzenie: [], ...command("UserPromptSubmit", "prompt-hook") } }, {});
  await hooks.prompt("hello", SIGNAL, { notify: (text) => void notices.push(text) });
  expect(notices).toEqual(["/config/danaco.settings.json: nieznane zdarzenie hooka NieznaneZdarzenie"]);
  expect(requests.map((request) => request.command)).toEqual(["prompt-hook"]);
});

test("hooks fire for native tools under their own names before the call, after the receipt and after the delivered result", async () => {
  const { hooks } = harness({}, {});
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
