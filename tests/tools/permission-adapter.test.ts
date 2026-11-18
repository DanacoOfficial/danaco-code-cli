// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { expect, test } from "bun:test";
import { mapDecision, mapRequest, permissionFromEnv, permissionFromGate } from "../../src/tools/permission-adapter.ts";
import type { GateContext } from "../../src/permissions/gate.ts";

const context = { mode: "default", isBypassAvailable: false, forRemoteExecution: false, rules: [], alwaysAllow: [], editTools: new Set<string>(), classifier: { classify: async () => ({ behavior: "allow" }) } } as unknown as GateContext;

test("permission-adapter: the tool request becomes a gate request with the target as content", () => {
  expect(mapRequest({ tool: "Bash", sideEffects: "exec", input: { command: "ls" }, target: "ls" })).toEqual({ tool: "Bash", input: { command: "ls" }, content: "ls" });
  expect(mapRequest({ tool: "Read", sideEffects: "read", input: {} })).toEqual({ tool: "Read", input: {} });
});

test("permission-adapter: allow, ask and deny map one to one, passthrough becomes ask and the reason detail is kept", () => {
  expect(mapDecision({ behavior: "allow", reason: { type: "rule", detail: "always-allow Read" } })).toEqual({ behavior: "allow", reason: "always-allow Read" });
  expect(mapDecision({ behavior: "deny", reason: { type: "mode" } })).toEqual({ behavior: "deny", reason: "mode" });
  expect(mapDecision({ behavior: "passthrough", reason: { type: "default" } }).behavior).toBe("ask");
  expect(mapDecision({ behavior: "allow", reason: { type: "hook" }, updatedInput: { command: "ls -la" } }).updatedInput).toEqual({ command: "ls -la" });
  expect(mapDecision({ behavior: "allow", reason: { type: "hook" }, updatedInput: "text" }).updatedInput).toBeUndefined();
});

test("permission-adapter: the built permission function routes through the injected gate", async () => {
  const seen: string[] = [];
  const permission = permissionFromGate(context, async (request) => {
    seen.push(request.tool);
    return { behavior: "ask", reason: { type: "safetyCheck", detail: "needs confirmation" } };
  });
  const decision = await permission({ tool: "Write", sideEffects: "write", input: { file_path: "/x" }, target: "/x" });
  expect(seen).toEqual(["Write"]);
  expect(decision).toEqual({ behavior: "ask", reason: "needs confirmation" });
});

test("permission-adapter: permissionFromEnv builds the gate context from the environment and honours overrides", async () => {
  const seen: Array<{ mode: string; remote: boolean }> = [];
  const permission = permissionFromEnv({}, { mode: "acceptEdits", forRemoteExecution: true }, async (_request, gate) => {
    seen.push({ mode: gate.mode, remote: gate.forRemoteExecution });
    return { behavior: "allow", reason: { type: "mode", detail: "acceptEdits" } };
  });
  const decision = await permission({ tool: "Edit", sideEffects: "write", input: {} });
  expect(seen).toEqual([{ mode: "acceptEdits", remote: true }]);
  expect(decision).toEqual({ behavior: "allow", reason: "acceptEdits" });
});
