// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           apps/cli/tests/terminal/slash.test.ts
// Responsibility:   Testy hosta poleceń ukośnikowych sprawdzają rozpoznanie poleceń i realizację efektów, także poleceń sesji.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { createBuiltinRegistry, createCommandRegistry } from "@danaco-code-cli/engine/commands/index.ts";
import type { Command, CommandResult } from "@danaco-code-cli/engine/commands/index.ts";
import { runSlash, snapshot } from "../../src/terminal/slash.ts";
import type { SlashHost } from "../../src/terminal/slash.ts";
import { contextReport, modelWindowInfo, resolveCoreConfig } from "@danaco-code-cli/engine/core/index.ts";
import { useLanguage } from "@danaco-code-cli/i18n/catalog.ts";

const REPORT = { ...contextReport({ usedTokens: 50000, model: modelWindowInfo(200000, 64000, "danaco-main", {}), setting: undefined, compactEnabled: true }, resolveCoreConfig({})), model: "danaco-main", compactEnabled: true };

function command(name: string, result: CommandResult, kind: Command["kind"] = "local"): Command {
  return { name, aliases: [], description: name, argumentHint: "", kind, run: () => result };
}

function host(models: string[] = [], directories: string[] = []): SlashHost {
  const registry = createCommandRegistry([
    command("hello", { text: "hi" }),
    command("leave", { text: "", effect: { kind: "quit" } }),
    command("switch", { text: "", effect: { kind: "setModel", model: "danaco-fast" } }),
    command("expand", { text: "expanded body" }, "prompt"),
    command("silent", { text: "" }),
    command("wipe", { text: "Started a new session.", effect: { kind: "clear" } }),
    command("theme", { text: "", effect: { kind: "setTheme", theme: "dark" } }),
    command("refresh-plugins", { text: "", effect: { kind: "reload", target: "plugins" } }),
    command("refresh-skills", { text: "", effect: { kind: "reload", target: "skills" } }),
    command("refresh-unknown", { text: "", effect: { kind: "reload", target: "other" } }),
    command("window", { text: "", effect: { kind: "setAutoCompact", tokens: 150000 } }),
  ]);
  return {
    engine: {
      model: "danaco-main",
      session: { id: "s-1", dir: "/tmp/s-1" },
      toolNames: ["read"],
      skills: [],
      programs: {
        tools: [],
        failures: { broken: "exit 1" },
        servers: [
          { name: "live", kind: "stdio", status: "connected" },
          { name: "broken", kind: "http", status: "failed", detail: "exit 1" },
        ],
        settled: async () => {},
        close() {},
      },
      setModel: (next: string) => models.push(next),
      reloadPlugins: () => "Reloaded 2 plugin(s); 0 failed.",
      reloadSkills: () => "Reloaded 3 skill(s).",
      context: () => REPORT,
      setAutoCompact: (tokens: number) => "Auto-compact window set to " + String(tokens) + " tokens.",
      instructions: {
        files: () => [],
        cwd: () => "/work",
        setCwd: async (path: string) => {
          directories.push(`cwd:${path}`);
        },
        addDirectory: async (path: string) => {
          directories.push(path);
        },
      },
    } as unknown as SlashHost["engine"],
    registry,
    version: "1.1.0",
    cwd: "/work",
  };
}

test("a plain message is left for the model", async () => {
  expect(await runSlash(host(), "hello there")).toBeUndefined();
});

test("an unknown slash command is left for the model", async () => {
  expect(await runSlash(host(), "/nonexistent")).toBeUndefined();
});

test("a local command returns its text", async () => {
  expect(await runSlash(host(), "/hello")).toEqual({ kind: "text", text: "hi" });
});

test("a command without text and effect produces no output", async () => {
  expect(await runSlash(host(), "/silent")).toEqual({ kind: "none" });
});

test("the quit effect ends the session", async () => {
  expect(await runSlash(host(), "/leave")).toEqual({ kind: "quit" });
});

test("the model switch effect updates the session model", async () => {
  const models: string[] = [];
  const outcome = await runSlash(host(models), "/switch");
  expect(models).toEqual(["danaco-fast"]);
  expect(outcome).toEqual({ kind: "text", text: "Model set to danaco-fast." });
});

test("a prompt command expands into a message for the model", async () => {
  expect(await runSlash(host(), "/expand")).toEqual({ kind: "prompt", text: "expanded body" });
});

test("an effect unsupported in the terminal is reported", async () => {
  expect(await runSlash(host(), "/theme")).toEqual({ kind: "text", text: 'The effect "setTheme" is not supported in the terminal session.' });
});

test("/clear asks the terminal to open a new session with the command text", async () => {
  expect(await runSlash(host(), "/wipe")).toEqual({ kind: "clear", text: "Started a new session." });
});

test("permission effects change the mode with an availability check, leave plan mode and add a working directory", async () => {
  const calls: string[] = [];
  let mode = "default";
  const permissions: NonNullable<SlashHost["permissions"]> = {
    mode: () => mode as never,
    setMode: (value) => {
      calls.push(`mode:${value}`);
      if (value === "auto") return { ok: false, error: { code: "unavailable", message: "auto mode needs the safety classifier" } };
      mode = value;
      return { ok: true, value: value as never };
    },
    leavePlan: () => {
      calls.push("leave");
      mode = "acceptEdits";
      return "acceptEdits";
    },
    addDirectory: (path) => {
      calls.push(`dir:${path}`);
      if (path === "/missing") return { ok: false, error: { code: "not-found", path, message: "directory does not exist" } };
      return { ok: true, value: { path, given: path, source: "session", asGiven: false } };
    },
  };
  const directories: string[] = [];
  const base = host([], directories);
  const registry = createCommandRegistry([
    command("plan", { text: "", effect: { kind: "setPermissionMode", mode: "plan" } }),
    command("auto", { text: "", effect: { kind: "setPermissionMode", mode: "auto" } }),
    command("back", { text: "", effect: { kind: "toggle", feature: "plan" } }),
    command("fast", { text: "", effect: { kind: "toggle", feature: "fast" } }),
    command("add", { text: "", effect: { kind: "addDir", path: "/data" } }),
    command("lost", { text: "", effect: { kind: "addDir", path: "/missing" } }),
  ]);
  const session: SlashHost = { ...base, registry, permissions };
  expect(await runSlash(session, "/plan")).toEqual({ kind: "text", text: "Permission mode set to plan." });
  expect(snapshot(session).permissionMode).toBe("plan");
  expect(await runSlash(session, "/auto")).toEqual({ kind: "text", text: "Permission mode not changed: auto mode needs the safety classifier." });
  expect(await runSlash(session, "/back")).toEqual({ kind: "text", text: "Permission mode set to acceptEdits." });
  expect(await runSlash(session, "/add")).toEqual({ kind: "text", text: "Working directory added: /data." });
  expect(await runSlash(session, "/lost")).toEqual({ kind: "text", text: "Working directory not added: directory does not exist." });
  expect((await runSlash(session, "/fast"))?.kind).toBe("text");
  expect(calls).toEqual(["mode:plan", "mode:auto", "leave", "dir:/data", "dir:/missing"]);
  expect(directories).toEqual(["/data"]);
  const bare: SlashHost = { ...base, registry };
  expect(await runSlash(bare, "/plan")).toEqual({ kind: "text", text: 'The effect "setPermissionMode" is not supported in the terminal session.' });
  expect(snapshot({ ...bare, permissionMode: "dontAsk" }).permissionMode).toBe("dontAsk");
  expect(snapshot(bare).permissionMode).toBe("default");
});

test("the reload effect calls the engine reload for plugins, skills and an unknown target", async () => {
  expect(await runSlash(host(), "/refresh-plugins")).toEqual({ kind: "text", text: "Reloaded 2 plugin(s); 0 failed." });
  expect(await runSlash(host(), "/refresh-skills")).toEqual({ kind: "text", text: "Reloaded 3 skill(s)." });
  const unknown = await runSlash(host(), "/refresh-unknown");
  expect(unknown?.kind).toBe("text");
  if (unknown?.kind === "text") expect(unknown.text).toContain("Unknown reload target");
});

test("the snapshot lists the commands, tools and every MCP server of the session, connected and failed", () => {
  const context = snapshot(host());
  expect(context.slashCommands).toContain("hello");
  expect(context.tools).toEqual(["read"]);
  expect(context.mcpServers).toEqual([
    { name: "live", status: "connected" },
    { name: "broken", status: "failed" },
  ]);
  expect(context.sessionId).toBe("s-1");
});

function sessionHost(confirmed: boolean[] = []): { host: SlashHost; forks: string[]; started: [string, string][]; titles: unknown[]; rewinds: [number, string][] } {
  const forks: string[] = [];
  const started: [string, string][] = [];
  const titles: unknown[] = [];
  const rewinds: [number, string][] = [];
  const sessions = [
    { sessionId: "s-1", title: "plan", lastActivity: 2 },
    { sessionId: "s-0", title: "older", lastActivity: 1 },
  ];
  const base = host();
  const engine: SlashHost["engine"] = {
    ...base.engine,
    rewind: {
      list: async () => "Turns:\n  1. first",
      preview: async (turn) => (turn === 9 ? { ok: false, text: "Tura 9 nie istnieje.", data: {} } : { ok: true, text: "preview of turn " + String(turn), data: { point: "cp-0" } }),
      turn: async (turn, mode) => {
        rewinds.push([turn, mode]);
        return mode === "code" ? { ok: true, text: "files restored" } : { ok: true, text: "rewound", prefill: "second question" };
      },
    },
    record: (entry) => void titles.push(entry),
  };
  const answers = [...confirmed];
  return {
    forks,
    started,
    titles,
    rewinds,
    host: {
      ...base,
      engine,
      registry: createBuiltinRegistry(),
      confirm: async () => answers.shift() ?? false,
      sessions: {
        directory: () => ({
          recent: (limit) => sessions.slice(0, limit),
          find: (value) => sessions.filter((session) => session.sessionId === value || session.title === value),
          titles: () => new Set(["plan (Branch)"]),
        }),
        fork: async (source) => {
          forks.push(source);
          return "s-" + String(forks.length + 1);
        },
        startTurn: (sessionId, prompt) => {
          started.push([sessionId, prompt]);
          return true;
        },
      },
    },
  };
}

test("/resume lists the sessions, switches to a named one and reports an unknown identifier", async () => {
  const { host: session } = sessionHost();
  const listed = await runSlash(session, "/resume");
  expect(listed?.kind).toBe("text");
  if (listed?.kind === "text") expect(listed.text).toContain("s-0  older");
  expect(await runSlash(session, "/resume older")).toEqual({ kind: "switch", sessionId: "s-0", text: "Resumed session s-0 (older)." });
  expect(await runSlash(session, "/continue s-0")).toMatchObject({ kind: "switch", sessionId: "s-0" });
  expect(await runSlash(session, "/resume nowhere")).toEqual({ kind: "text", text: "No conversation found with session ID: nowhere" });
  const { sessions: _sessions, ...bare } = session;
  expect(await runSlash(bare, "/resume s-0")).toEqual({ kind: "text", text: "Session commands are not available in this session." });
});

test("/fork copies the conversation and stays, /branch copies it under a free title and switches", async () => {
  const { host: session, forks, started } = sessionHost();
  expect(await runSlash(session, "/fork")).toEqual({ kind: "text", text: "Forked conversation into session s-2. Resume it with: /resume s-2" });
  const prompted = await runSlash(session, "/fork write the tests");
  expect(prompted?.kind === "text" ? prompted.text : "").toContain("runs in the forked session in the background");
  expect(started).toEqual([["s-3", "write the tests"]]);
  expect(await runSlash(session, "/branch")).toEqual({
    kind: "switch",
    sessionId: "s-4",
    title: "plan (Branch 2)",
    text: 'Branched conversation "plan (Branch 2)". You are now in the new branch (session s-4). Use /resume s-1 to return to the original, or run danaco-code -r s-1 in a new terminal.',
  });
  expect(forks).toEqual(["s-1", "s-1", "s-1"]);
});

test("/rewind lists the turns, asks before rewinding and fills the input line with the message of the cut turn", async () => {
  const { host: session, rewinds } = sessionHost([false, true, true]);
  expect(await runSlash(session, "/rewind")).toEqual({ kind: "text", text: "Turns:\n  1. first" });
  expect(await runSlash(session, "/rewind 2")).toEqual({ kind: "text", text: "Rewind cancelled." });
  expect(await runSlash(session, "/rewind 2")).toEqual({ kind: "prefill", text: "rewound", prefill: "second question" });
  expect(await runSlash(session, "/undo 2 code")).toEqual({ kind: "text", text: "files restored" });
  expect(await runSlash(session, "/rewind 9")).toEqual({ kind: "text", text: "Rewind not possible: Tura 9 nie istnieje." });
  expect(rewinds).toEqual([[2, "both"], [2, "code"]]);
});

test("slash replies follow the process language", async () => {
  const { host: session } = sessionHost([false]);
  const { sessions: _sessions, ...bare } = session;
  useLanguage("pl");
  try {
    expect(await runSlash(bare, "/resume s-0")).toEqual({ kind: "text", text: "Polecenia sesji są niedostępne w tej sesji." });
    expect(await runSlash(session, "/rewind 2")).toEqual({ kind: "text", text: "Anulowano przewinięcie." });
  } finally {
    useLanguage("en");
  }
});

test("/rename appends the title of the session", async () => {
  const { host: session, titles } = sessionHost();
  expect(await runSlash(session, "/rename build fixes")).toEqual({ kind: "text", text: "Zmieniono nazwę sesji na build fixes." });
  expect(titles).toEqual([{ type: "custom-title", customTitle: "build fixes", source: "user" }]);
});

test("the snapshot carries the context report of the session and the auto-compact effect reaches the session", async () => {
  const context = snapshot(host());
  expect([context.contextTokens, context.contextLimit]).toEqual([50000, 200000]);
  expect(context.context).toEqual({ autoCompactWindow: 200000, source: "auto", threshold: 167000, autoCompactEnabled: true, level: "ok", indicator: undefined, notice: undefined });
  expect(await runSlash(host(), "/window")).toEqual({ kind: "text", text: "Auto-compact window set to 150000 tokens." });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
