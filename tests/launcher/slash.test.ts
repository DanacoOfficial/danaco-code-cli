// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy hosta poleceń ukośnikowych sprawdzają rozpoznanie poleceń i realizację efektów.

import { expect, test } from "bun:test";
import { createCommandRegistry } from "../../src/commands/index.ts";
import type { Command, CommandResult } from "../../src/commands/index.ts";
import { runSlash, snapshot } from "../../src/launcher/slash.ts";
import type { SlashHost } from "../../src/launcher/slash.ts";
import { contextReport, modelWindowInfo, resolveCoreConfig } from "../../src/core/index.ts";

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
    command("wipe", { text: "", effect: { kind: "clear" } }),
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
  const outcome = await runSlash(host(), "/wipe");
  expect(outcome?.kind).toBe("text");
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

test("the snapshot carries the context report of the session and the auto-compact effect reaches the session", async () => {
  const context = snapshot(host());
  expect([context.contextTokens, context.contextLimit]).toEqual([50000, 200000]);
  expect(context.context).toEqual({ autoCompactWindow: 200000, source: "auto", threshold: 167000, autoCompactEnabled: true, level: "ok", indicator: undefined, notice: undefined });
  expect(await runSlash(host(), "/window")).toEqual({ kind: "text", text: "Auto-compact window set to 150000 tokens." });
});
