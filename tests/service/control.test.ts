// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy obsługi żądań sterujących: nadpisanie trybu uprawnień MCP w stanie sesji oraz cofnięcie
// rozmowy delegowane do silnika.

import { expect, test } from "bun:test";
import { handleControlRequest } from "../../src/service/control.ts";
import type { ControlContext, ControlResult } from "../../src/service/control.ts";
import { createSessionState } from "../../src/service/state.ts";

function sync(result: ControlResult | Promise<ControlResult>): ControlResult {
  return result as ControlResult;
}

function context(extra: Partial<ControlContext> = {}): ControlContext {
  return {
    state: createSessionState("s1", "default"),
    version: "1.1.0",
    protocolVersion: "1",
    isTurnRunning: () => false,
    abortTurn: () => {},
    dropQueued: () => [],
    endSession: () => {},
    setModel: () => {},
    contextUsage: () => ({}),
    sessionCost: () => ({}),
    settings: () => ({}),
    mcpStatus: () => [],
    ...extra,
  };
}

test("set_mcp_permission_mode_override stores the override and validates the mode", () => {
  const ctx = context();
  const base = { subtype: "set_mcp_permission_mode_override" as const, serverName: "files" };
  const set = { ...base, mode: "plan" } as const;
  expect(handleControlRequest(set, ctx)).toEqual({ ok: true });
  expect(ctx.state.mcpPermissionOverrides.files).toBe("plan");
  const clear = { ...base, mode: null } as const;
  expect(handleControlRequest(clear, ctx)).toEqual({ ok: true });
  expect(ctx.state.mcpPermissionOverrides.files).toBeNull();
  const wild = { ...base, mode: "wild" } as never;
  expect(sync(handleControlRequest(wild, ctx)).ok).toBe(false);
  const noName = { ...base, serverName: "", mode: null } as const;
  expect(sync(handleControlRequest(noName, ctx)).ok).toBe(false);
});

test("set_permission_mode resolves the alias, refuses internal modes and follows the availability port", () => {
  const plain = context();
  expect(handleControlRequest({ subtype: "set_permission_mode", mode: "manual" } as never, plain)).toEqual({ ok: true, response: { mode: "default" } });
  expect(handleControlRequest({ subtype: "set_permission_mode", mode: "plan" }, plain)).toEqual({ ok: true, response: { mode: "plan" } });
  expect(plain.state.permissionMode).toBe("plan");
  for (const mode of ["bubble", "wild", 5, null]) {
    const refused = sync(handleControlRequest({ subtype: "set_permission_mode", mode } as never, plain));
    expect(refused).toMatchObject({ ok: false, code: "invalid_mode" });
  }
  const seen: string[] = [];
  const guarded = context({
    setPermissionMode: (mode) => {
      seen.push(mode);
      return mode === "auto" ? { ok: false, error: { code: "unavailable", message: "auto mode needs the safety classifier" } } : { ok: true, value: mode as never };
    },
  });
  expect(sync(handleControlRequest({ subtype: "set_permission_mode", mode: "auto" }, guarded))).toEqual({
    ok: false,
    error: "Cannot set permission mode to auto: auto mode needs the safety classifier",
    code: "mode_unavailable",
  });
  expect(guarded.state.permissionMode).toBe("default");
  expect(handleControlRequest({ subtype: "set_permission_mode", mode: "acceptEdits" }, guarded)).toEqual({ ok: true, response: { mode: "acceptEdits" } });
  expect(guarded.state.permissionMode).toBe("acceptEdits");
  expect(seen).toEqual(["auto", "acceptEdits"]);
});

test("set_mcp_permission_mode_override reaches the permission sector and reports its refusal", () => {
  const seen: [string, string | null][] = [];
  const ctx = context({
    setMcpOverride: (server, mode) => {
      seen.push([server, mode]);
      return server === "locked" ? { ok: false, error: { code: "invalid", message: "the override was refused" } } : { ok: true, value: undefined };
    },
  });
  const base = { subtype: "set_mcp_permission_mode_override" as const };
  expect(handleControlRequest({ ...base, serverName: "files", mode: "plan" }, ctx)).toEqual({ ok: true });
  expect(sync(handleControlRequest({ ...base, serverName: "locked", mode: "plan" }, ctx))).toEqual({ ok: false, error: "the override was refused", code: "invalid_mode" });
  expect(sync(handleControlRequest({ ...base, serverName: "files", mode: "bubble" } as never, ctx)).ok).toBe(false);
  expect(seen).toEqual([["files", "plan"], ["locked", "plan"]]);
  expect(ctx.state.mcpPermissionOverrides).toEqual({ files: "plan" });
});

test("rewind_conversation delegates to the engine and is unsupported without it", () => {
  const seen: string[] = [];
  const rewind = (request: { target: string }): boolean => {
    seen.push(request.target);
    return request.target === "m1";
  };
  const ctx = context({ rewind });
  const first = { subtype: "rewind_conversation", target_message_uuid: "m1" } as const;
  expect(handleControlRequest(first, ctx)).toEqual({ ok: true });
  expect(seen).toEqual(["m1"]);
  const missing = { subtype: "rewind_conversation", target_message_uuid: "x" } as const;
  expect(sync(handleControlRequest(missing, ctx)).ok).toBe(false);
  const noHook = { subtype: "rewind_conversation", target_message_uuid: "m1" } as const;
  expect(handleControlRequest(noHook, context())).toEqual({
    ok: false,
    error: "Unsupported control request subtype: rewind_conversation",
    code: "unsupported_request",
  });
  const badShape = { subtype: "rewind_conversation" } as never;
  expect(sync(handleControlRequest(badShape, ctx)).ok).toBe(false);
});

test("mcp_read_resource and mcp_call delegate to the MCP client", async () => {
  const reads: [string, string][] = [];
  const calls: [string, Record<string, unknown>][] = [];
  const ctx = context({
    mcpReadResource: async (server, uri) => {
      reads.push([server, uri]);
      return { contents: [] };
    },
    mcpCall: async (tool, args) => {
      calls.push([tool, args]);
      return { content: [] };
    },
  });
  const read = { subtype: "mcp_read_resource", serverName: "files", uri: "ui://x" } as const;
  expect(await handleControlRequest(read, ctx)).toEqual({ ok: true, response: { contents: [] } });
  expect(reads).toEqual([["files", "ui://x"]]);
  const call = { subtype: "mcp_call", tool: "mcp__files__find", arguments: { q: "a" } } as const;
  expect(await handleControlRequest(call, ctx)).toEqual({ ok: true, response: { content: [] } });
  expect(calls).toEqual([["mcp__files__find", { q: "a" }]]);
  const bad = { subtype: "mcp_call", tool: "" } as const;
  const badResult = await handleControlRequest(bad, ctx);
  expect(badResult.ok).toBe(false);
  const noClient = { subtype: "mcp_read_resource", serverName: "files", uri: "ui://x" } as const;
  expect(await handleControlRequest(noClient, context())).toEqual({
    ok: false,
    error: "Unsupported control request subtype: mcp_read_resource",
    code: "unsupported_request",
  });
});
