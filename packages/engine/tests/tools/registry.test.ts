// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/registry.test.ts
// Responsibility:   Testy rejestru wbudowanych narzędzi: komplet narzędzi natywnych z wykazu przeniesienia, pozostające narzędzia Code CLI, brak powtórzeń nazw oraz wykonanie przez kontekst z bramką uprawnień.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NativeSessions } from "@danaco-code-cli/engine/tools/native-adapter/session.ts";
import { NATIVE_WITHHELD, OPERATOR_WINDOWS } from "@danaco-code-cli/engine/tools/native-adapter/tools.ts";
import { extraAgentsTools } from "@danaco-code-cli/engine/tools/agents/index.ts";
import { createBuiltinRegistry, createToolContext, remainingToolDefinitions, runBuiltinTool } from "@danaco-code-cli/engine/tools/registry.ts";
import type { ToolRegistry } from "@danaco-code-cli/engine/tools/tool.ts";

const IMPORT_RECORD = join(import.meta.dir, "..", "..", "src", "tools", "native", "IMPORT.json");
const REMAINING = [
  "Agent",
  "AgentControl",
  "ListMcpResources",
  "ReadMcpResource",
  "ReadMcpResourceDir",
  "ReportFindings",
  "ScheduleWakeup",
  "SendMessage",
  "SubagentHandback",
  "TeamCreate",
  "TeamStatus",
  "TeamTeardown",
  "ToolSearch",
  "Workflow",
];
/** Narzędzia natywne dodane w Code CLI, których nie ma w zapisie przeniesienia z repozytorium narzędzi. */
const OWN_NATIVE = ["SessionTarget"];
const SHORT_LIMIT = 500;
/** Te narzędzia steruje wyłącznie Operator; ich oznaczenie pochodzi ze znacznika `operator` wykazu przeniesienia oraz z okien Operatora. */
const OPERATOR_ONLY = ["SessionRewind", "SubcorAssist", "SubpromAssist", "SubverAssist"];

let dir = "";
let sessions = new NativeSessions();
let registry: ToolRegistry;

function env(): Record<string, string> {
  return { PATH: "/usr/bin:/bin", HOME: dir, DANACO_CODE_CLI_PROGRAMS_ROOT: join(dir, "programs") };
}

function importRecord(): { tools: { name: string; operator: boolean }[] } {
  return JSON.parse(readFileSync(IMPORT_RECORD, "utf8")) as { tools: { name: string; operator: boolean }[] };
}

function importedTools(): string[] {
  return importRecord().tools.map((tool) => tool.name);
}

function offeredTools(): string[] {
  return importedTools().filter((name) => !Object.hasOwn(NATIVE_WITHHELD, name) && !OPERATOR_ONLY.includes(name));
}

function contextWith(behavior: "allow" | "ask" | "deny", asked: string[] = [], reason?: string) {
  return createToolContext({
    env: env(),
    cwd: dir,
    signal: new AbortController().signal,
    session: { dir, id: "test" },
    emit: () => undefined,
    permission: async (request) => (asked.push(`${request.tool}:${request.sideEffects}`), reason === undefined ? { behavior } : { behavior, reason }),
  });
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "danaco-registry-"));
  mkdirSync(join(dir, "programs", "catalog", "registry"), { recursive: true });
  sessions = new NativeSessions();
  const built = createBuiltinRegistry(env(), sessions);
  if (!built.ok) throw built.error;
  registry = built.value;
});

afterEach(async () => {
  await sessions.shutdownAll("test finished");
  rmSync(dir, { recursive: true, force: true });
});

test("the registry holds every imported native tool except the withheld ones and every remaining Code CLI tool", () => {
  const imported = importedTools();
  expect(imported.length).toBe(130);
  expect(registry.names()).toEqual([...offeredTools(), ...OWN_NATIVE, ...REMAINING].sort());
  expect(remainingToolDefinitions(env()).map((tool) => tool.name).sort()).toEqual(REMAINING);
});

test("no name repeats and the aliases of the removed ports are not registered", () => {
  const names = registry.names();
  expect(new Set(names).size).toBe(names.length);
  expect(Object.keys(NATIVE_WITHHELD).filter((name) => !importedTools().includes(name))).toEqual([]);
  for (const name of ["ListAgents", "TaskStop"]) expect(names).not.toContain(name);
  expect(extraAgentsTools(env()).map((tool) => tool.name)).not.toContain("ListAgents");
});

test("a native tool enters the start listing with its short description and an open schema", () => {
  const native = new Set(importedTools());
  const wire = registry.wire().filter((tool) => native.has(tool.name));
  expect(wire.map((tool) => tool.name)).toEqual(offeredTools().sort());
  for (const tool of wire) {
    expect(tool.description.length).toBeGreaterThan(0);
    expect(tool.description.length).toBeLessThanOrEqual(SHORT_LIMIT);
    expect(tool.input_schema).toEqual({ type: "object", properties: {}, additionalProperties: true });
  }
});

test("a tool driven only by the Operator is not offered to the model", () => {
  const marked = importRecord().tools.filter((tool) => tool.operator).map((tool) => tool.name);
  expect([...marked, ...OPERATOR_WINDOWS].sort()).toEqual(OPERATOR_ONLY);
  for (const name of OPERATOR_ONLY) expect(registry.get(name)).toBeUndefined();
});

test("SearchWeb leaves the registry when the Operator switches web search off", () => {
  const built = createBuiltinRegistry({ ...env(), DANACO_CODE_CLI_TOOLS_WEB_SEARCH_ENABLED: "0" }, sessions);
  if (!built.ok) throw built.error;
  expect(built.value.names()).not.toContain("SearchWeb");
  expect(built.value.names().length).toBe(registry.names().length - 1);
});

test("an unknown tool and a non-object input are errors and no native session is opened for them", async () => {
  expect((await runBuiltinTool(registry, "NoSuchTool", {}, contextWith("allow"))).ok).toBe(false);
  expect((await runBuiltinTool(registry, "Read", "text", contextWith("allow"))).ok).toBe(false);
  expect(sessions.get(dir)).toBeUndefined();
});

test("a read tool and an MCP tool are settled by the permission gate before they run", async () => {
  const ran: string[] = [];
  const view = { version: 1, root: { kind: "text" } } as never;
  for (const name of ["mcp__files__write", "Custom"]) {
    registry.register({ name, description: "", inputSchema: { type: "object", properties: {} }, sideEffects: "exec", run: async () => (ran.push(name), { view }) });
  }
  const asked: string[] = [];
  const denied = await runBuiltinTool(registry, "Read", { file_path: join(dir, "absent-file-for-test") }, contextWith("deny", asked, "denied by a permission rule"));
  expect(denied.ok ? "" : `${denied.error.code}: ${denied.error.message}`).toBe("permission: permission denied for Read: denied by a permission rule");
  const unanswered = await runBuiltinTool(registry, "mcp__files__write", {}, contextWith("ask", asked));
  expect(unanswered.ok ? "" : unanswered.error.message).toBe("operator confirmation required for mcp__files__write");
  expect(ran).toEqual([]);
  expect(sessions.get(dir)).toBeUndefined();
  expect((await runBuiltinTool(registry, "mcp__files__write", {}, contextWith("allow", asked))).ok).toBe(true);
  expect((await runBuiltinTool(registry, "Custom", {}, contextWith("deny", asked))).ok).toBe(true);
  expect(ran).toEqual(["mcp__files__write", "Custom"]);
  expect(asked).toEqual(["Read:read", "mcp__files__write:exec", "mcp__files__write:exec"]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
