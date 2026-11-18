// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy definicji narzędzi agentów w tle: nazwy, schematy wejścia, adnotacje, rejestracja
// i grupa zmiennych TOOLS_AGENTS.

import { expect, test } from "bun:test";
import { ToolRegistry } from "../../../src/tools/tool.ts";
import { AGENTS_TOOLS, TOOLS_AGENTS, agentsTools, readAgentsSettings, registerAgents } from "../../../src/tools/agents/index.ts";
import { groupNames } from "../../../src/config/index.ts";

test("the subsystem exposes exactly the five agent tools with PascalCase names", () => {
  expect(AGENTS_TOOLS.map((tool) => tool.name).sort()).toEqual(["AgentList", "AgentResult", "AgentSend", "AgentStart", "AgentStop"]);
});

test("every input schema is flat, always carries required and forbids unknown fields", () => {
  for (const tool of AGENTS_TOOLS) {
    expect(tool.inputSchema.type).toBe("object");
    expect(Array.isArray(tool.inputSchema.required)).toBe(true);
    expect(tool.inputSchema.additionalProperties).toBe(false);
  }
  const byName = Object.fromEntries(AGENTS_TOOLS.map((tool) => [tool.name, tool]));
  expect(byName["AgentStart"]?.inputSchema.required).toEqual(["task"]);
  expect(byName["AgentResult"]?.inputSchema.required).toEqual(["number"]);
  expect(byName["AgentSend"]?.inputSchema.required).toEqual(["number", "text"]);
  expect(byName["AgentStop"]?.inputSchema.required).toEqual(["number"]);
  expect(byName["AgentList"]?.inputSchema.required).toEqual([]);
});

test("the number field has minimum 1 and the example 3 on result, send and stop", () => {
  for (const name of ["AgentResult", "AgentSend", "AgentStop"]) {
    const tool = AGENTS_TOOLS.find((item) => item.name === name);
    expect(tool?.inputSchema.properties["number"]).toMatchObject({ type: "integer", minimum: 1, examples: [3] });
  }
});

test("schemas carry the limits of the original: task length, turns, budget, wait and message size", () => {
  const byName = Object.fromEntries(AGENTS_TOOLS.map((tool) => [tool.name, tool]));
  const start = byName["AgentStart"]!.inputSchema.properties;
  expect(start["task"]).toMatchObject({ minLength: 20, maxLength: 100000 });
  expect(start["description"]).toMatchObject({ maxLength: 120 });
  expect(start["model"]).toMatchObject({ maxLength: 200 });
  expect(start["directory"]).toMatchObject({ maxLength: 4096 });
  expect(start["max_turns"]).toMatchObject({ minimum: 0, maximum: 1000, default: 0 });
  expect(start["budget_usd"]).toMatchObject({ minimum: 0, maximum: 1000, default: 0 });
  expect(start["notify"]?.enum).toEqual(["none", "finish", "error"]);
  expect(start["role"]?.enum).toEqual(["researcher", "executor", "controller", "debugger"]);
  expect(start["effort"]?.enum).toEqual(["low", "medium", "high", "xhigh", "max"]);
  expect(start["type"]?.enum).toEqual(["ogolny", "orkiestrator", "rozpoznanie", "weryfikator", "wykonawca"]);
  expect(byName["AgentResult"]!.inputSchema.properties["wait_s"]).toMatchObject({ minimum: 0, maximum: 3, default: 0 });
  expect(byName["AgentResult"]!.inputSchema.properties["full"]).toMatchObject({ type: "boolean", default: false });
  expect(byName["AgentSend"]!.inputSchema.properties["text"]).toMatchObject({ minLength: 1, maxLength: 50000 });
  expect(byName["AgentList"]!.inputSchema.properties["state"]?.enum).toEqual(["all", "working", "finished", "failed", "stopped", "error", "starting", "ready"]);
  expect(byName["AgentList"]!.inputSchema.properties["wait_s"]).toMatchObject({ minimum: 0, maximum: 3, default: 0 });
});

test("descriptions and titles never mention the old tool names and refer to the new ones", () => {
  for (const tool of AGENTS_TOOLS) {
    const text = JSON.stringify(tool.description) + JSON.stringify(tool.inputSchema);
    expect(text).not.toContain("danaco_agent_");
    expect(text).not.toContain("danaco_read");
    expect(text).not.toContain("danaco_shell");
  }
  expect(AGENTS_TOOLS.find((tool) => tool.name === "AgentStart")?.description).toContain("`AgentResult`");
  expect(AGENTS_TOOLS.find((tool) => tool.name === "AgentList")?.description).toContain("`AgentResult`");
});

test("annotations and side effects follow the original: start exec, send and stop write, result and list read-only", () => {
  const byName = Object.fromEntries(AGENTS_TOOLS.map((tool) => [tool.name, tool]));
  expect(byName["AgentStart"]?.sideEffects).toBe("exec");
  expect(byName["AgentStart"]?.annotations).toEqual({ readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true });
  expect(byName["AgentSend"]?.sideEffects).toBe("write");
  expect(byName["AgentSend"]?.annotations).toEqual({ readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false });
  expect(byName["AgentStop"]?.annotations).toEqual({ readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false });
  for (const name of ["AgentResult", "AgentList"]) {
    expect(byName[name]?.sideEffects).toBe("read");
    expect(byName[name]?.annotations).toEqual({ readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });
  }
});

test("registerAgents registers all tools once and reports duplicates on a second registration", () => {
  const registry = new ToolRegistry();
  expect(registerAgents(registry)).toEqual([]);
  expect(registry.names()).toEqual(["AgentList", "AgentResult", "AgentSend", "AgentStart", "AgentStop"]);
  expect(registerAgents(registry).length).toBe(5);
});

test("the TOOLS_AGENTS group carries the defaults of the original and reads overrides from the environment", () => {
  const defaults = readAgentsSettings({});
  expect(defaults.TASK_MIN_CHARS).toBe(20);
  expect(defaults.MAX_TURNS).toBe(1000);
  expect(defaults.MAX_BUDGET_USD).toBe(1000);
  expect(defaults.MAX_SCOPE_DIRS).toBe(10);
  expect(defaults.TOTAL_LIMIT).toBe(1000);
  expect(defaults.WAIT_MAX_S).toBe(3);
  expect(defaults.RESULT_MAX_LINES).toBe(40);
  expect(defaults.RESULT_MAX_CHARS).toBe(4000);
  expect(defaults.FULL_RESULT_LIMIT).toBe(10000);
  expect(defaults.STOP_WAIT_S).toBe(2.5);
  expect(defaults.STOP_GRACE_S).toBe(15);
  expect(defaults.FOLLOW).toBe(false);
  expect(defaults.FOLLOW_STEP_S).toBe(30);
  expect(defaults.NOTIFY_DEFAULT).toBe("finish");
  expect(defaults.BASE_DIR_TEMPLATE).toBe("/{host}/danaco-cache/accounts/{user}/agenci-w-tle");
  expect(groupNames(TOOLS_AGENTS)).toContain("DANACO_TOOLS_AGENTS_WAIT_MAX_S");
  expect(TOOLS_AGENTS.head).toBe("DANACO_CODE_CLI_TOOLS_AGENTS");
  const custom = readAgentsSettings({ DANACO_TOOLS_AGENTS_WAIT_MAX_S: "5", DANACO_TOOLS_AGENTS_TYPES: "a,b" });
  expect(custom.WAIT_MAX_S).toBe(5);
  expect(custom.TYPES).toEqual(["a", "b"]);
  const tools = agentsTools(custom);
  expect(tools.find((tool) => tool.name === "AgentStart")?.inputSchema.properties["type"]?.enum).toEqual(["a", "b"]);
  expect(tools.find((tool) => tool.name === "AgentResult")?.inputSchema.properties["wait_s"]?.maximum).toBe(5);
});
