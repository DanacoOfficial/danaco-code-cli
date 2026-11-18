// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy rejestru i wbudowanych poleceń „/”. Sprawdzają rozkład wiersza na polecenie i argument,
// listę z polecenia help oraz efekty i teksty poszczególnych poleceń dla ustalonej migawki stanu.

import { expect, test } from "bun:test";
import { createBuiltinRegistry } from "../../src/commands/index.ts";
import type { CommandContext } from "../../src/commands/index.ts";

const context: CommandContext = {
  model: "o1",
  permissionMode: "default",
  cwd: "/projekt",
  sessionId: "sesja-1",
  danacoVersion: "1.1.0",
  protocolVersion: "1",
  tools: ["Read", "Write"],
  skills: [],
  slashCommands: [],
  mcpServers: [{ name: "danaco-files", status: "ready" }],
  memoryFiles: ["DANACO.md"],
  models: [
    { code: "o1", label: "Opus" },
    { code: "h1", label: "Haiku" },
  ],
  costUsd: 0.1234,
  turns: 3,
  contextTokens: 50000,
  contextLimit: 200000,
  hooks: ["dcc_language"],
};

test("parse splits a slash line into command and argument", () => {
  const registry = createBuiltinRegistry();
  const parsed = registry.parse("/model h1");
  expect(parsed?.command.name).toBe("model");
  expect(parsed?.args).toBe("h1");
  expect(registry.parse("/nieznane")).toBeUndefined();
});

test("help lists every registered command", async () => {
  const registry = createBuiltinRegistry();
  const help = registry.find("help");
  const result = await help!.run("", context);
  expect(result.text).toContain("/help");
  expect(result.text).toContain("/model");
  expect(result.text).toContain("/compact");
});

test("model without argument shows the current model and choices", async () => {
  const registry = createBuiltinRegistry();
  const result = await registry.find("model")!.run("", context);
  expect(result.text).toContain("o1");
  expect(result.text).toContain("Haiku");
  expect(result.effect).toBeUndefined();
});

test("model with a known code returns a set-model effect", async () => {
  const registry = createBuiltinRegistry();
  const result = await registry.find("model")!.run("h1", context);
  expect(result.effect).toEqual({ kind: "setModel", model: "h1" });
});

test("model with an unknown code is rejected without an effect", async () => {
  const registry = createBuiltinRegistry();
  const result = await registry.find("model")!.run("x9", context);
  expect(result.effect).toBeUndefined();
  expect(result.text).toContain("Nieznane");
});

test("permissions rejects an unknown mode and accepts a known one", async () => {
  const registry = createBuiltinRegistry();
  expect((await registry.find("permissions")!.run("x", context)).effect).toBeUndefined();
  expect((await registry.find("permissions")!.run("plan", context)).effect).toEqual({ kind: "setPermissionMode", mode: "plan" });
});

test("clear and compact return their effects", async () => {
  const registry = createBuiltinRegistry();
  expect((await registry.find("clear")!.run("", context)).effect).toEqual({ kind: "clear" });
  expect((await registry.find("compact")!.run("", context)).effect).toEqual({ kind: "compact" });
});

test("cost and context render values from the snapshot", async () => {
  const registry = createBuiltinRegistry();
  expect((await registry.find("cost")!.run("", context)).text).toContain("0.1234");
  expect((await registry.find("context")!.run("", context)).text).toContain("25%");
});

test("mcp and memory list the loaded resources", async () => {
  const registry = createBuiltinRegistry();
  expect((await registry.find("mcp")!.run("", context)).text).toContain("danaco-files");
  expect((await registry.find("memory")!.run("", context)).text).toContain("DANACO.md");
});

test("resume requires a session identifier", async () => {
  const registry = createBuiltinRegistry();
  expect((await registry.find("resume")!.run("", context)).effect).toBeUndefined();
  expect((await registry.find("resume")!.run("sesja-9", context)).effect).toEqual({ kind: "resume", sessionId: "sesja-9" });
});

test("effort accepts a known level and rejects others", async () => {
  const registry = createBuiltinRegistry();
  expect((await registry.find("effort")!.run("high", context)).effect).toEqual({ kind: "setEffort", level: "high" });
  expect((await registry.find("effort")!.run("turbo", context)).effect).toBeUndefined();
});

test("autocompact parses a positive token count", async () => {
  const registry = createBuiltinRegistry();
  expect((await registry.find("autocompact")!.run("500000", context)).effect).toEqual({ kind: "setAutoCompact", tokens: 500000 });
  expect((await registry.find("autocompact")!.run("zero", context)).effect).toBeUndefined();
});

test("agents and tasks open their views", async () => {
  const registry = createBuiltinRegistry();
  expect((await registry.find("agents")!.run("", context)).effect).toEqual({ kind: "openView", view: "agents" });
  expect((await registry.find("list-agents")!.run("", context)).effect).toEqual({ kind: "openView", view: "agents" });
  expect((await registry.find("tasks")!.run("", context)).effect).toEqual({ kind: "openView", view: "tasks" });
});

test("rename and add-dir require an argument", async () => {
  const registry = createBuiltinRegistry();
  expect((await registry.find("rename")!.run("", context)).effect).toBeUndefined();
  expect((await registry.find("rename")!.run("plan prac", context)).effect).toEqual({ kind: "rename", title: "plan prac" });
  expect((await registry.find("add-dir")!.run("/x", context)).effect).toEqual({ kind: "addDir", path: "/x" });
});
