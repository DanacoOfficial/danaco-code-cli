// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/hooks/user-hooks.test.ts
// Responsibility:   Testy hooków użytkownika z plików ustawień: wczytywanie z katalogu konfiguracji użytkownika i z katalogów projektu, walidacja wpisów, dopasowanie narzędzi, przekład wyniku polecenia na decyzję oraz uruchomienie prawdziwego polecenia powłoki z ładunkiem na standardowym wejściu, kodem 2, limitem czasu i zmienną katalogu.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { HookRegistry } from "@danaco-code-cli/engine/hooks/registry.ts";
import { decisionFromResult, loadUserHooks, matcherCovers, parseUserHooks, registerUserHooks, spawnCommand, userHookFiles } from "@danaco-code-cli/engine/hooks/user-hooks.ts";
import type { UserHookSpec } from "@danaco-code-cli/engine/hooks/user-hooks.ts";

const SPEC: UserHookSpec = { event: "PreToolUse", matcher: "Bash", command: "x", timeoutSeconds: 5, origin: "plik" };

test("the hook files are the user settings file followed by the project files from the root to the working directory", () => {
  expect(userHookFiles({ configDirectory: "/users/jan/.config/danaco-code", cwd: "/work/projekt" })).toEqual([
    "/users/jan/.config/danaco-code/danaco.settings.json",
    "/work/.danaco/danaco.settings.json",
    "/work/projekt/.danaco/danaco.settings.json",
  ]);
});

test("entries are read from the hooks key with defaults for the timeout and an empty matcher", () => {
  const loaded = parseUserHooks(JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "a" }] }], PostToolUse: [{ matcher: "Edit", hooks: [{ type: "command", command: "b", timeout: 3 }] }] } }), "plik");
  expect(loaded.problems).toEqual([]);
  expect(loaded.specs).toEqual([
    { event: "Stop", matcher: null, command: "a", timeoutSeconds: 60, origin: "plik" },
    { event: "PostToolUse", matcher: "Edit", command: "b", timeoutSeconds: 3, origin: "plik" },
  ]);
});

test("invalid entries are reported and the valid ones stay", () => {
  const loaded = parseUserHooks(JSON.stringify({ hooks: { Nieznane: [], Stop: "nie lista", PreToolUse: [{ hooks: [{ type: "http", command: "a" }, { type: "command" }, { type: "command", command: "dobry" }] }] } }), "plik");
  expect(loaded.specs.map((spec) => spec.command)).toEqual(["dobry"]);
  expect(loaded.problems).toEqual([
    "plik: nieznane zdarzenie hooka Nieznane",
    "plik: zdarzenie Stop musi zawierać listę",
    "plik: hook zdarzenia PreToolUse musi mieć typ command i niepuste polecenie",
    "plik: hook zdarzenia PreToolUse musi mieć typ command i niepuste polecenie",
  ]);
  expect(parseUserHooks("to nie jest JSON", "plik")).toEqual({ specs: [], problems: [] });
  expect(parseUserHooks(JSON.stringify({ hooks: [] }), "plik").problems).toEqual(["plik: klucz hooks musi być obiektem"]);
  expect(parseUserHooks(JSON.stringify({ inne: 1 }), "plik")).toEqual({ specs: [], problems: [] });
});

test("user and project files are loaded together in order", () => {
  const files: Record<string, string> = {
    "/cfg/danaco.settings.json": JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "user" }] }] } }),
    "/p/.danaco/danaco.settings.json": JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "project" }] }] } }),
  };
  const loaded = loadUserHooks({ configDirectory: "/cfg", cwd: "/p/sub", read: (path) => files[path] });
  expect(loaded.specs.map((spec) => spec.command)).toEqual(["user", "project"]);
});

test("a matcher applies only to the events that carry a tool name", () => {
  expect(matcherCovers(SPEC, { tool_name: "Bash" })).toBe(true);
  expect(matcherCovers(SPEC, { tool_name: "Read" })).toBe(false);
  expect(matcherCovers(SPEC, {})).toBe(false);
  expect(matcherCovers({ ...SPEC, matcher: "*" }, { tool_name: "Read" })).toBe(true);
  expect(matcherCovers({ ...SPEC, matcher: null }, { tool_name: "Read" })).toBe(true);
  expect(matcherCovers({ ...SPEC, event: "SessionStart" }, {})).toBe(true);
  expect(matcherCovers({ ...SPEC, matcher: "(" }, { tool_name: "Bash" })).toBe(false);
});

test("the result of a command becomes a decision, a context and a notice", () => {
  const base = { stderr: "", timedOut: false };
  expect(decisionFromResult({ ...base, exitCode: 2, stdout: "", stderr: " powód \n" }, {}, "PreToolUse")).toEqual({ action: "deny", reason: "powód" });
  expect(decisionFromResult({ ...base, exitCode: 0, stdout: "" }, {}, "PreToolUse")).toBeUndefined();
  expect(decisionFromResult({ ...base, exitCode: 0, stdout: "", stderr: "informacja" }, {}, "Stop")).toEqual({ notice: "informacja" });
  expect(decisionFromResult({ ...base, exitCode: 1, stdout: "", stderr: "błąd" }, {}, "Stop")).toBeUndefined();
  const json = JSON.stringify({ decision: "block", reason: "nie", systemMessage: "komunikat", hookSpecificOutput: { additionalContext: "kontekst", sessionTitle: "tytuł" } });
  expect(decisionFromResult({ ...base, exitCode: 0, stdout: json }, {}, "Stop")).toEqual({ action: "deny", reason: "nie", context: "kontekst", notice: "komunikat", title: "tytuł" });
  const permission = JSON.stringify({ hookSpecificOutput: { permissionDecision: "allow" } });
  expect(decisionFromResult({ ...base, exitCode: 0, stdout: permission }, {}, "PreToolUse")).toEqual({ action: "allow" });
});

test("registering the specs adds one handler per spec and the returned function removes them", async () => {
  const registry = new HookRegistry();
  const seen: string[] = [];
  const forget = registerUserHooks(registry, [SPEC, { ...SPEC, event: "Stop", matcher: null, command: "stop" }], {
    cwd: "/p",
    env: {},
    run: async (request) => {
      seen.push(request.command);
      return { exitCode: 0, stdout: "", stderr: "", timedOut: false };
    },
  });
  expect(registry.handlersFor("PreToolUse")).toHaveLength(1);
  const handler = registry.handlersFor("Stop")[0];
  await handler?.run({ x: 1 }, { target: "Stop", sessionId: "s", signal: new AbortController().signal, clock: { now: () => 0, monotonicNow: () => 0, setTimeout: () => () => undefined }, hardKillOnBudget: true });
  expect(seen).toEqual(["stop"]);
  expect(handler?.budgetMs).toBe(6000);
  forget();
  expect(registry.handlersFor("PreToolUse")).toHaveLength(0);
});

test("a real command gets the payload on standard input, the project directory variable and reports its exit code", async () => {
  const ok = await spawnCommand({ command: 'cat; echo "$DANACO_PROJECT_DIR" 1>&2', input: '{"a":1}', cwd: "/tmp", env: { PATH: process.env["PATH"] ?? "", DANACO_PROJECT_DIR: "/tmp" }, timeoutMs: 5000 });
  expect(ok).toEqual({ exitCode: 0, stdout: '{"a":1}', stderr: "/tmp\n", timedOut: false });
  const refused = await spawnCommand({ command: "echo powód 1>&2; exit 2", input: "{}", cwd: "/tmp", env: { PATH: process.env["PATH"] ?? "" }, timeoutMs: 5000 });
  expect(refused).toMatchObject({ exitCode: 2, stderr: "powód\n", timedOut: false });
});

test("a command that outlives its limit is killed and reported as timed out", async () => {
  const slow = await spawnCommand({ command: "sleep 30", input: "{}", cwd: "/tmp", env: { PATH: process.env["PATH"] ?? "" }, timeoutMs: 200 });
  expect(slow.timedOut).toBe(true);
  expect(slow.exitCode).not.toBe(0);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
