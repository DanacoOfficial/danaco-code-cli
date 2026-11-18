// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy obsługi żądań sterujących: nadpisanie trybu uprawnień MCP w stanie sesji oraz cofnięcie
// rozmowy delegowane do silnika.

import { expect, test } from "bun:test";
import { handleControlRequest } from "../../src/service/control.ts";
import type { ControlContext } from "../../src/service/control.ts";
import { createSessionState } from "../../src/service/state.ts";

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
  expect(handleControlRequest(wild, ctx).ok).toBe(false);
  const noName = { ...base, serverName: "", mode: null } as const;
  expect(handleControlRequest(noName, ctx).ok).toBe(false);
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
  expect(handleControlRequest(missing, ctx).ok).toBe(false);
  const noHook = { subtype: "rewind_conversation", target_message_uuid: "m1" } as const;
  expect(handleControlRequest(noHook, context())).toEqual({
    ok: false,
    error: "Unsupported control request subtype: rewind_conversation",
    code: "unsupported_request",
  });
  const badShape = { subtype: "rewind_conversation" } as never;
  expect(handleControlRequest(badShape, ctx).ok).toBe(false);
});
