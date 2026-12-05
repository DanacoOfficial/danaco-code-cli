// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/permission-adapter.test.ts
// Responsibility:   Testy adaptera uprawnień narzędzi: mapowanie żądań i decyzji, bramka sesji i podagenta.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll, expect, test } from "bun:test";
import { join } from "node:path";
import {
  DEFERRED_REASON,
  mapDecision,
  mapRequest,
  nativeRefusal,
  needsGateBeforeRun,
  previewFromGate,
  permissionForSubagent,
  permissionFromEnv,
  permissionFromGate,
  permissionFromRuntime,
} from "@danaco-code-cli/engine/tools/permission-adapter.ts";
import { subagentGateContext } from "@danaco-code-cli/engine/permissions/context.ts";
import type { GateContext } from "@danaco-code-cli/engine/permissions/gate.ts";
import type { ToolDefinition } from "@danaco-code-cli/engine/tools/tool.ts";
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

test("permission-adapter: read tools, MCP tools and every native tool are gated before they run", () => {
  expect(needsGateBeforeRun(definition("Read", "read"))).toBe(true);
  expect(needsGateBeforeRun(definition("mcp__files__write", "exec"))).toBe(true);
  expect(needsGateBeforeRun(definition("Write", "write"))).toBe(true);
  expect(needsGateBeforeRun(definition("Bash", "exec"))).toBe(true);
  expect(needsGateBeforeRun(definition("Workflow", "exec"))).toBe(false);
  expect(needsGateBeforeRun(definition("Custom", "write"))).toBe(false);
});

test("permission-adapter: admission before the executor uses the side effect of the command and defers the question of a self-asking call", async () => {
  const seen: string[] = [];
  const asking = permissionFromGate(context, async (request) => {
    seen.push(`${request.tool}:${request.sideEffects}`);
    return { behavior: "ask", reason: { type: "default", detail: "needs confirmation" } };
  });
  const admit = (name: string, sideEffects: ToolDefinition["sideEffects"], input: Record<string, unknown>) => {
    expect(needsGateBeforeRun(definition(name, sideEffects))).toBe(true);
    return asking({ tool: name, sideEffects, input });
  };
  expect(await admit("Work", "exec", { action: "list" })).toMatchObject({ behavior: "ask" });
  expect(await admit("Edit", "write", { action: "plan" })).toMatchObject({ behavior: "ask" });
  expect(await admit("Edit", "write", { action: "apply", plan_id: "p1" })).toEqual({ behavior: "allow", reason: DEFERRED_REASON, reasonType: "default", deferred: true });
  expect(await admit("Bash", "exec", { command: "make" })).toMatchObject({ behavior: "allow", deferred: true });
  expect(await admit("TaskCreate", "write", { subject: "x" })).toMatchObject({ behavior: "ask" });
  expect(seen).toEqual(["Work:read", "Edit:read", "Edit:write", "Bash:exec", "TaskCreate:write"]);
});

test("permission-adapter: a question is deferred only in the step in which the registry ordered the admission", async () => {
  const asking = permissionFromGate(context, async () => ({ behavior: "ask", reason: { type: "default" } }));
  const request = { tool: "Bash", sideEffects: "exec" as const, input: { command: "make" } };
  expect((await asking(request)).behavior).toBe("ask");
  needsGateBeforeRun(definition("Bash", "exec"));
  await Promise.resolve();
  expect((await asking(request)).behavior).toBe("ask");
  needsGateBeforeRun(definition("Write", "write"));
  expect((await asking(request)).behavior).toBe("ask");
  needsGateBeforeRun(definition("Bash", "exec"));
  expect(await asking(request)).toMatchObject({ behavior: "allow", deferred: true });
  expect((await asking(request)).behavior).toBe("ask");
});

test("permission-adapter: writes outside the write roots are refused at every stage", async () => {
  const allowing = permissionFromGate(context, async () => ({ behavior: "allow", reason: { type: "mode", detail: "bypassPermissions" } }));
  expect(await allowing({ tool: "Work", sideEffects: "exec", input: { action: "pause" }, target: "operator:pause all" })).toMatchObject({ behavior: "allow" });
  expect((await allowing({ tool: "Write", sideEffects: "write", input: { paths: ["/x"], outside_scope: true }, target: "/x" })).behavior).toBe("deny");
  expect((await allowing({ tool: "Write", sideEffects: "write", input: { paths: ["/x"], outside_scope: false }, target: "/x" })).behavior).toBe("allow");
  expect(nativeRefusal({ tool: "Bash", sideEffects: "exec", input: { command: "ls" } })).toBeUndefined();
});

test("permission-adapter: the preview answers from the gate with the side effect of the command and without the consent hook", async () => {
  const seen: Array<{ effects: string | undefined; hook: boolean }> = [];
  const hooked = { ...context, hook: async () => undefined } as GateContext;
  const preview = previewFromGate(hooked, async (request, gate) => {
    seen.push({ effects: request.sideEffects, hook: gate.hook !== undefined });
    return { behavior: "ask", reason: { type: "default" } };
  });
  expect((await preview({ tool: "Bash", sideEffects: "exec", input: { command: "make" } })).behavior).toBe("ask");
  expect((await preview({ tool: "Work", sideEffects: "exec", input: { action: "list" } })).behavior).toBe("ask");
  expect(seen).toEqual([{ effects: "exec", hook: false }, { effects: "read", hook: false }]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
