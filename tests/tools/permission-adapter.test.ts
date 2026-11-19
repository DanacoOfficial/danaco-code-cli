// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy adaptera uprawnień narzędzi: mapowanie żądań i decyzji, bramka sesji i podagenta.

import { afterAll, expect, test } from "bun:test";
import { join } from "node:path";
import {
  mapDecision,
  mapRequest,
  needsGateBeforeRun,
  permissionForSubagent,
  permissionFromEnv,
  permissionFromGate,
  permissionFromRuntime,
} from "../../src/tools/permission-adapter.ts";
import { subagentGateContext } from "../../src/permissions/context.ts";
import type { GateContext } from "../../src/permissions/gate.ts";
import type { ToolDefinition } from "../../src/tools/tool.ts";
import { createWorkspace, runtimeIn } from "../permissions/gate-fixture.ts";

const workspace = createWorkspace();
afterAll(() => workspace.cleanup());

const context = { mode: "default", isBypassAvailable: false, forRemoteExecution: false, rules: [], alwaysAllow: [], editTools: new Set<string>(), classifier: { classify: async () => ({ behavior: "allow" }) } } as unknown as GateContext;

function definition(name: string, sideEffects: ToolDefinition["sideEffects"]): ToolDefinition {
  return { name, description: "", inputSchema: { type: "object", properties: {} }, sideEffects, run: async () => ({ view: { version: 1, root: { kind: "text" } } as never }) };
}

test("permission-adapter: the tool request becomes a gate request with side effects, the command and the target as content", () => {
  expect(mapRequest({ tool: "Bash", sideEffects: "exec", input: { command: "ls" }, target: "ls" })).toEqual({ tool: "Bash", input: { command: "ls" }, sideEffects: "exec", command: "ls", content: "ls" });
  expect(mapRequest({ tool: "Read", sideEffects: "read", input: {} })).toEqual({ tool: "Read", input: {}, sideEffects: "read" });
  expect(mapRequest({ tool: "Cron", sideEffects: "write", input: { command: 5 } }).command).toBeUndefined();
  const inherited = Object.create({ command: "rm -rf /" }) as Record<string, unknown>;
  expect(mapRequest({ tool: "Bash", sideEffects: "exec", input: inherited }).command).toBeUndefined();
});

test("permission-adapter: allow, ask and deny map one to one, passthrough becomes ask and the reason detail is kept", () => {
  expect(mapDecision({ behavior: "allow", reason: { type: "rule", detail: "always-allow Read" } })).toEqual({ behavior: "allow", reason: "always-allow Read", reasonType: "rule" });
  expect(mapDecision({ behavior: "deny", reason: { type: "mode", mode: "dontAsk" } })).toEqual({ behavior: "deny", reason: "mode", reasonType: "mode", mode: "dontAsk" });
  expect(mapDecision({ behavior: "passthrough", reason: { type: "default" } }).behavior).toBe("ask");
  expect(mapDecision({ behavior: "allow", reason: { type: "hook" }, updatedInput: { command: "ls -la" } }).updatedInput).toEqual({ command: "ls -la" });
  expect(mapDecision({ behavior: "allow", reason: { type: "hook" }, updatedInput: "text" }).updatedInput).toBeUndefined();
});

test("permission-adapter: the data of a question reaches the host", () => {
  const suggestion = { type: "setMode" as const, mode: "acceptEdits" as const, destination: "session" as const };
  const mapped = mapDecision({ behavior: "ask", reason: { type: "scope", detail: "outside" }, permissionSuggestions: [suggestion], blockedPath: "/etc/x", suppressAlwaysAllowRule: true, forwardToParent: true });
  expect(mapped).toEqual({ behavior: "ask", reason: "outside", reasonType: "scope", permissionSuggestions: [suggestion], blockedPath: "/etc/x", firm: true, forwardToParent: true });
});

test("permission-adapter: the built permission function routes through the injected gate", async () => {
  const seen: string[] = [];
  const permission = permissionFromGate(context, async (request) => {
    seen.push(request.tool);
    return { behavior: "ask", reason: { type: "safetyCheck", detail: "needs confirmation" } };
  });
  const decision = await permission({ tool: "Write", sideEffects: "write", input: { file_path: "/x" }, target: "/x" });
  expect(seen).toEqual(["Write"]);
  expect(decision).toEqual({ behavior: "ask", reason: "needs confirmation", reasonType: "safetyCheck" });
});

test("permission-adapter: permissionFromEnv builds the gate context from the environment and honours overrides", async () => {
  const seen: Array<{ mode: string; remote: boolean }> = [];
  const host = { cwd: workspace.cwd, home: workspace.home };
  const permission = permissionFromEnv({}, { mode: "acceptEdits", forRemoteExecution: true }, async (_request, gate) => {
    seen.push({ mode: gate.mode, remote: gate.forRemoteExecution });
    return { behavior: "allow", reason: { type: "mode", detail: "acceptEdits" } };
  }, host);
  const decision = await permission({ tool: "Edit", sideEffects: "write", input: {} });
  expect(seen).toEqual([{ mode: "acceptEdits", remote: true }]);
  expect(decision).toEqual({ behavior: "allow", reason: "acceptEdits", reasonType: "mode" });
});

test("permission-adapter: a runtime gate follows the live mode and rules of the session", async () => {
  const runtime = runtimeIn(workspace);
  const permission = permissionFromRuntime(runtime);
  const target = join(workspace.cwd, "a.txt");
  const request = { tool: "Write", sideEffects: "write" as const, input: { file_path: target }, target };
  expect((await permission(request)).behavior).toBe("ask");
  runtime.setMode("acceptEdits");
  expect((await permission(request)).behavior).toBe("allow");
  runtime.setMode("plan");
  const floor = await permission(request);
  expect(floor).toMatchObject({ behavior: "ask", reasonType: "mode", mode: "plan", firm: true });
  runtime.leavePlan();
  runtime.applyUpdates([{ type: "addRules", rules: [{ tool: "Write" }], behavior: "deny", destination: "session" }], "operator");
  expect((await permission(request)).behavior).toBe("deny");
});

test("permission-adapter: a subagent question is forwarded to the permission function of the parent session", async () => {
  const runtime = runtimeIn(workspace);
  const asked: string[] = [];
  const parent = async (request: { tool: string }) => {
    asked.push(request.tool);
    return { behavior: "allow" as const, reason: "approved by the parent" };
  };
  const permission = permissionForSubagent(subagentGateContext(runtime.context), parent);
  const inside = await permission({ tool: "Read", sideEffects: "read", input: { file_path: join(workspace.cwd, "a.txt") } });
  expect(inside.behavior).toBe("allow");
  expect(asked).toEqual([]);
  const command = await permission({ tool: "Bash", sideEffects: "exec", input: { command: "npm install" } });
  expect(command).toEqual({ behavior: "allow", reason: "approved by the parent" });
  expect(asked).toEqual(["Bash"]);
  runtime.applyUpdates([{ type: "addRules", rules: [{ tool: "Bash" }], behavior: "deny", destination: "session" }], "operator");
  expect((await permission({ tool: "Bash", sideEffects: "exec", input: { command: "npm install" } })).behavior).toBe("deny");
  expect(asked).toEqual(["Bash"]);
});

test("permission-adapter: read tools and MCP tools are gated before they run", () => {
  expect(needsGateBeforeRun(definition("Read", "read"))).toBe(true);
  expect(needsGateBeforeRun(definition("mcp__files__write", "exec"))).toBe(true);
  expect(needsGateBeforeRun(definition("Write", "write"))).toBe(false);
  expect(needsGateBeforeRun(definition("Bash", "exec"))).toBe(false);
});
