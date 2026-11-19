// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy rejestru wbudowanych narzędzi: komplet narzędzi natywnych z wykazu przeniesienia, pozostające
// narzędzia Code CLI, brak powtórzeń nazw oraz wykonanie przez kontekst z bramką uprawnień.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NativeSessions } from "../../src/tools/bridge/session.ts";
import { NATIVE_WITHHELD, REMAINING_WITHHELD } from "../../src/tools/bridge/tools.ts";
import { extraAgentsTools } from "../../src/tools/agents/index.ts";
import { createBuiltinRegistry, createToolContext, remainingToolDefinitions, runBuiltinTool } from "../../src/tools/registry.ts";
import type { ToolRegistry } from "../../src/tools/tool.ts";

const IMPORT_RECORD = join(import.meta.dir, "..", "..", "src", "tools", "native", "IMPORT.json");
const REMAINING = ["Agent", "AgentControl", "ScheduleWakeup", "SendMessage", "SubagentHandback", "TeamCreate", "TeamStatus", "TeamTeardown", "Workflow"];
const SHORT_LIMIT = 500;

let dir = "";
let sessions = new NativeSessions();
let registry: ToolRegistry;

function env(): Record<string, string> {
  return { PATH: "/usr/bin:/bin", HOME: dir };
}

function importedTools(): string[] {
  const record = JSON.parse(readFileSync(IMPORT_RECORD, "utf8")) as { tools: { name: string }[] };
  return record.tools.map((tool) => tool.name);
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
  const native = imported.filter((name) => !Object.hasOwn(NATIVE_WITHHELD, name));
  expect(imported.length).toBe(130);
  expect(registry.names()).toEqual([...native, ...REMAINING].sort());
  expect(remainingToolDefinitions(env()).map((tool) => tool.name).sort()).toEqual(REMAINING);
});

test("no name repeats and the withheld tools are named in the overlap table only", () => {
  const names = registry.names();
  expect(new Set(names).size).toBe(names.length);
  expect(Object.keys(NATIVE_WITHHELD).filter((name) => !importedTools().includes(name))).toEqual([]);
  expect(Object.keys(REMAINING_WITHHELD).sort()).toEqual(["ListAgents", "TaskStop"]);
  for (const name of Object.keys(REMAINING_WITHHELD)) expect(names).not.toContain(name);
  expect(extraAgentsTools(env()).map((tool) => tool.name)).toContain("ListAgents");
});

test("a native tool enters the start listing with its short description and an open schema", () => {
  const native = new Set(importedTools());
  const wire = registry.wire().filter((tool) => native.has(tool.name));
  expect(wire.length).toBe(130 - Object.keys(NATIVE_WITHHELD).length);
  for (const tool of wire) {
    expect(tool.description.length).toBeGreaterThan(0);
    expect(tool.description.length).toBeLessThanOrEqual(SHORT_LIMIT);
    expect(tool.input_schema).toEqual({ type: "object", properties: {}, additionalProperties: true });
  }
});

test("SearchWeb leaves the registry when the Operator switches web search off", () => {
  const built = createBuiltinRegistry({ ...env(), DANACO_TOOLS_WEB_SEARCH_ENABLED: "0" }, sessions);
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
