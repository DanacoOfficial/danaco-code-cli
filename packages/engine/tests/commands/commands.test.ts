// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/commands/commands.test.ts
// Responsibility:   Testy rejestru i wbudowanych poleceń „/”. Sprawdzają rozkład wiersza na polecenie i argument, listę z polecenia help oraz efekty i teksty poszczególnych poleceń dla ustalonej migawki stanu.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { createBuiltinRegistry } from "@danaco-code-cli/engine/commands/index.ts";
import type { CommandContext } from "@danaco-code-cli/engine/commands/index.ts";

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

test("parse accepts any whitespace character as the separator between command and argument", () => {
  const registry = createBuiltinRegistry();
  const withNewline = registry.parse("/goal\nskończ raport");
  expect(withNewline?.command.name).toBe("goal");
  expect(withNewline?.args).toBe("skończ raport");
  expect(registry.parse("/model\th1")?.command.name).toBe("model");
  expect(registry.parse("/model")?.args).toBe("");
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
  expect((await registry.find("permissions")!.run("manual", context)).effect).toEqual({ kind: "setPermissionMode", mode: "default" });
  expect((await registry.find("permissions")!.run("auto", context)).effect).toEqual({ kind: "setPermissionMode", mode: "auto" });
  expect((await registry.find("permissions")!.run("bubble", context)).effect).toBeUndefined();
  expect((await registry.find("permissions")!.run("", context)).text).toContain("default, plan, acceptEdits, dontAsk, auto, bypassPermissions");
});

test("clear and compact return their effects", async () => {
  const registry = createBuiltinRegistry();
  expect((await registry.find("clear")!.run("", context)).effect).toEqual({ kind: "clear" });
  expect((await registry.find("compact")!.run("", context)).effect).toEqual({ kind: "compact", instructions: "" });
  expect((await registry.find("compact")!.run(" skup się na testach ", context)).effect).toEqual({ kind: "compact", instructions: "skup się na testach" });
});

test("cost and context render values from the snapshot", async () => {
  const registry = createBuiltinRegistry();
  expect((await registry.find("cost")!.run("", context)).text).toContain("0.1234");
  expect((await registry.find("context")!.run("", context)).text).toContain("25%");
  const snapshot = { autoCompactWindow: 200000, source: "auto", threshold: 167000, autoCompactEnabled: true, level: "warn" as const, indicator: "84% context used", notice: undefined };
  const text = (await registry.find("context")!.run("", { ...context, contextTokens: 150000, context: snapshot })).text;
  expect(text.split("\n")).toEqual(["Kontekst: 150000 z 200000 tokenów (75%).", "Autokompakcja: okno 200000 tokenów (źródło auto), próg 167000 tokenów.", "Poziom: warn.", "84% context used"]);
  const disabled = (await registry.find("context")!.run("", { ...context, context: { ...snapshot, autoCompactEnabled: false, level: "ok", indicator: undefined } })).text;
  expect(disabled).toContain("Autokompakcja wyłączona.");
});

test("mcp and memory list the loaded resources", async () => {
  const registry = createBuiltinRegistry();
  expect((await registry.find("mcp")!.run("", context)).text).toContain("danaco-files");
  expect((await registry.find("memory")!.run("", context)).text).toContain("DANACO.md");
});

test("resume lists the sessions without an argument and resumes the named one; rewind, branch and fork pass their arguments", async () => {
  const registry = createBuiltinRegistry();
  expect((await registry.find("resume")!.run("", context)).effect).toEqual({ kind: "resume" });
  expect((await registry.find("resume")!.run("sesja-9", context)).effect).toEqual({ kind: "resume", sessionId: "sesja-9" });
  expect(registry.find("continue")?.name).toBe("resume");
  expect((await registry.find("rewind")!.run("", context)).effect).toEqual({ kind: "rewind" });
  expect((await registry.find("rewind")!.run("2 code", context)).effect).toEqual({ kind: "rewind", turn: 2, mode: "code" });
  expect((await registry.find("undo")!.run("3", context)).effect).toEqual({ kind: "rewind", turn: 3, mode: "both" });
  expect((await registry.find("rewind")!.run("zero", context)).effect).toBeUndefined();
  expect((await registry.find("branch")!.run("plan B", context)).effect).toEqual({ kind: "branch", title: "plan B" });
  expect((await registry.find("fork")!.run("", context)).effect).toEqual({ kind: "fork" });
});

test("effort accepts a known level and rejects others", async () => {
  const registry = createBuiltinRegistry();
  expect((await registry.find("effort")!.run("high", context)).effect).toEqual({ kind: "setEffort", level: "high" });
  expect((await registry.find("effort")!.run("turbo", context)).effect).toBeUndefined();
});

test("autocompact parses a positive token count", async () => {
  const registry = createBuiltinRegistry();
  expect((await registry.find("autocompact")!.run("500000", context)).effect).toEqual({ kind: "setAutoCompact", tokens: 500000 });
  expect((await registry.find("autocompact")!.run("150k", context)).effect).toEqual({ kind: "setAutoCompact", tokens: 150000 });
  expect((await registry.find("autocompact")!.run("1m", context)).effect).toEqual({ kind: "setAutoCompact", tokens: 1000000 });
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

test("plan switches to plan permission mode and leaves it when called in plan mode", async () => {
  const registry = createBuiltinRegistry();
  expect((await registry.find("plan")!.run("", context)).effect).toEqual({ kind: "setPermissionMode", mode: "plan" });
  expect((await registry.find("plan")!.run("", { ...context, permissionMode: "plan" })).effect).toEqual({ kind: "toggle", feature: "plan" });
});

test("toggles return a toggle effect with the feature name", async () => {
  const registry = createBuiltinRegistry();
  expect((await registry.find("fast")!.run("", context)).effect).toEqual({ kind: "toggle", feature: "fast" });
  expect((await registry.find("brief")!.run("", context)).effect).toEqual({ kind: "toggle", feature: "brief" });
  expect((await registry.find("pause-memory")!.run("", context)).effect).toEqual({ kind: "toggle", feature: "memory" });
});

test("the pause-memory message reports a toggle instead of a fixed paused state", async () => {
  const registry = createBuiltinRegistry();
  expect((await registry.find("pause-memory")!.run("", context)).text).toBe("Przełączono wstrzymanie korzystania z pamięci.");
});

test("tui accepts only known renderers", async () => {
  const registry = createBuiltinRegistry();
  expect((await registry.find("tui")!.run("fullscreen", context)).effect).toEqual({ kind: "setRenderer", renderer: "fullscreen" });
  expect((await registry.find("tui")!.run("nieznany", context)).effect).toBeUndefined();
});

test("subtask and goal require arguments", async () => {
  const registry = createBuiltinRegistry();
  expect((await registry.find("subtask")!.run("", context)).effect).toBeUndefined();
  expect((await registry.find("subtask")!.run("zrób X", context)).effect).toEqual({ kind: "subtask", prompt: "zrób X" });
  expect((await registry.find("goal")!.run("skończ raport", context)).effect).toEqual({ kind: "setGoal", goal: "skończ raport" });
});

test("reload commands target skills and plugins", async () => {
  const registry = createBuiltinRegistry();
  expect((await registry.find("reload-skills")!.run("", context)).effect).toEqual({ kind: "reload", target: "skills" });
  expect((await registry.find("reload-plugins")!.run("", context)).effect).toEqual({ kind: "reload", target: "plugins" });
});

test("diff opens the changes view and import needs a path", async () => {
  const registry = createBuiltinRegistry();
  expect((await registry.find("diff")!.run("", context)).effect).toEqual({ kind: "openView", view: "diff" });
  expect((await registry.find("import")!.run("", context)).effect).toBeUndefined();
  expect((await registry.find("import")!.run("/x.txt", context)).effect).toEqual({ kind: "importFile", path: "/x.txt" });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
