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

function command(name: string, result: CommandResult, kind: Command["kind"] = "local"): Command {
  return { name, aliases: [], description: name, argumentHint: "", kind, run: () => result };
}

function host(models: string[] = []): SlashHost {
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
