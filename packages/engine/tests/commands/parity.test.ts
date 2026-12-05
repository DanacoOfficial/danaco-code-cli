// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/commands/parity.test.ts
// Responsibility:   Testy parytetu Tabeli 2: brakujące polecenie /stats, aliasy referencyjne oraz wzmocnione polecenia zasobów /mcp /hooks /memory /skills zasilane danymi skonfigurowanymi.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { createBuiltinRegistry } from "@danaco-code-cli/engine/commands/index.ts";
import type { CommandContext } from "@danaco-code-cli/engine/commands/index.ts";

const base: CommandContext = {
  model: "o1",
  permissionMode: "default",
  cwd: "/projekt",
  sessionId: "sesja-1",
  danacoVersion: "1.1.0",
  protocolVersion: "1",
  tools: ["Read", "mcp__danaco-files__List"],
  skills: ["coding"],
  slashCommands: [],
  mcpServers: [{ name: "danaco-files", status: "ready" }],
  memoryFiles: ["DANACO.md"],
  hooks: ["dcc_language"],
  models: [{ code: "o1", label: "Opus" }],
  costUsd: 0.1,
  turns: 2,
  contextTokens: 1000,
  contextLimit: 200000,
};

test("stats is an alias of usage and renders cost and context", async () => {
  const registry = createBuiltinRegistry();
  expect(registry.find("stats")?.name).toBe("usage");
  const result = await registry.find("stats")!.run("", base);
  expect(result.text).toContain("0.1000");
  expect(result.text).toContain("200000");
});

test("reference aliases resolve to their commands", () => {
  const registry = createBuiltinRegistry();
  expect(registry.find("allowed-tools")?.name).toBe("permissions");
  expect(registry.find("name")?.name).toBe("rename");
  expect(registry.find("bashes")?.name).toBe("tasks");
});

test("mcp lists configured servers with scope and tool count", async () => {
  const registry = createBuiltinRegistry();
  const ctx: CommandContext = {
    ...base,
    mcpServersConfigured: [{ name: "danaco-data", status: "connected", scope: "project", toolCount: 4 }],
  };
  const text = (await registry.find("mcp")!.run("", ctx)).text;
  expect(text).toContain("danaco-data");
  expect(text).toContain("zakres project");
  expect(text).toContain("narzędzia: 4");
});

test("mcp falls back to the session servers when no configuration is supplied", async () => {
  const registry = createBuiltinRegistry();
  const text = (await registry.find("mcp")!.run("", base)).text;
  expect(text).toContain("danaco-files");
  expect(text).toContain("narzędzia: List");
});

test("mcp with a management action returns a manageMcp effect", async () => {
  const registry = createBuiltinRegistry();
  expect((await registry.find("mcp")!.run("reconnect danaco-files", base)).effect).toEqual({
    kind: "manageMcp",
    action: "reconnect",
    server: "danaco-files",
  });
  expect((await registry.find("mcp")!.run("disable", base)).effect).toEqual({ kind: "manageMcp", action: "disable", server: "all" });
  expect((await registry.find("mcp")!.run("bogus", base)).effect).toBeUndefined();
});

test("hooks groups configured entries by event and falls back to the session list", async () => {
  const registry = createBuiltinRegistry();
  const ctx: CommandContext = {
    ...base,
    hooksConfigured: [
      { event: "PreToolUse", command: "guard.sh", source: "settings", matcher: "Bash" },
      { event: "PreToolUse", command: "audit.sh" },
    ],
  };
  const grouped = (await registry.find("hooks")!.run("", ctx)).text;
  expect(grouped).toContain("PreToolUse:");
  expect(grouped).toContain("guard.sh [Bash] (settings)");
  expect(grouped).toContain("audit.sh");
  expect((await registry.find("hooks")!.run("", base)).text).toContain("dcc_language");
});

test("memory shows managed files with scope and opens the editor on edit", async () => {
  const registry = createBuiltinRegistry();
  const ctx: CommandContext = {
    ...base,
    memoryFilesManaged: [{ path: "/projekt/DANACO.md", scope: "project" }],
  };
  expect((await registry.find("memory")!.run("", ctx)).text).toContain("/projekt/DANACO.md (project)");
  expect((await registry.find("memory")!.run("edit", ctx)).effect).toEqual({ kind: "editMemory", scope: "project" });
  expect((await registry.find("memory")!.run("", base)).text).toContain("DANACO.md");
});

test("skills shows managed entries with source and description", async () => {
  const registry = createBuiltinRegistry();
  const ctx: CommandContext = {
    ...base,
    skillsManaged: [{ name: "coding", source: "plugin", description: "Pisanie kodu" }],
  };
  const text = (await registry.find("skills")!.run("", ctx)).text;
  expect(text).toContain("coding (plugin) — Pisanie kodu");
  expect((await registry.find("skills")!.run("", base)).text).toContain("coding");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
