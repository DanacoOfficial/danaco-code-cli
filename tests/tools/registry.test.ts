// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy rejestru wbudowanych narzędzi i wykonania narzędzia przez kontekst z env.

import { expect, test } from "bun:test";
import { createBuiltinRegistry, createToolContext, runBuiltinTool } from "../../src/tools/registry.ts";

/** Środowisko testowe: jedyne źródło ustawień. */
const ENV = { PATH: "/usr/bin:/bin", HOME: "/tmp" };

test("registers every builtin tool without a name collision", () => {
  const built = createBuiltinRegistry(ENV);
  expect(built.ok).toBe(true);
  if (!built.ok) return;
  const names = built.value.names();
  expect(names.length).toBeGreaterThanOrEqual(70);
  expect(new Set(names).size).toBe(names.length);
  for (const expected of ["Read", "Write", "Edit", "Bash", "Fetch"]) expect(names).toContain(expected);
});

test("wire definitions carry name and input schema for every tool", () => {
  const built = createBuiltinRegistry(ENV);
  if (!built.ok) throw built.error;
  const wire = built.value.wire();
  expect(wire.length).toBe(built.value.names().length);
  for (const tool of wire) {
    expect(typeof tool.name).toBe("string");
    expect(typeof tool.input_schema).toBe("object");
  }
});

test("reports an unknown tool and invalid arguments as errors instead of throwing", async () => {
  const built = createBuiltinRegistry(ENV);
  if (!built.ok) throw built.error;
  const context = createToolContext({
    env: ENV,
    cwd: "/tmp",
    signal: new AbortController().signal,
    session: { dir: "/tmp", id: "test" },
    emit: () => undefined,
  });
  expect((await runBuiltinTool(built.value, "NoSuchTool", {}, context)).ok).toBe(false);
  expect((await runBuiltinTool(built.value, "Read", { file_path: 5 }, context)).ok).toBe(false);
});

test("a read tool and an MCP tool are settled by the permission gate before they run", async () => {
  const built = createBuiltinRegistry(ENV);
  if (!built.ok) throw built.error;
  const ran: string[] = [];
  const view = { version: 1, root: { kind: "text" } } as never;
  for (const name of ["mcp__files__write", "Custom"]) {
    built.value.register({ name, description: "", inputSchema: { type: "object", properties: {} }, sideEffects: "exec", run: async () => (ran.push(name), { view }) });
  }
  const asked: string[] = [];
  const contextWith = (behavior: "allow" | "ask" | "deny", reason?: string) =>
    createToolContext({
      env: ENV,
      cwd: "/tmp",
      signal: new AbortController().signal,
      session: { dir: "/tmp", id: "test" },
      emit: () => undefined,
      permission: async (request) => (asked.push(`${request.tool}:${request.sideEffects}`), reason === undefined ? { behavior } : { behavior, reason }),
    });
  const denied = await runBuiltinTool(built.value, "Read", { file_path: "/tmp/absent-file-for-test" }, contextWith("deny", "denied by a permission rule"));
  expect(denied.ok ? "" : `${denied.error.code}: ${denied.error.message}`).toBe("permission: permission denied for Read: denied by a permission rule");
  const unanswered = await runBuiltinTool(built.value, "mcp__files__write", {}, contextWith("ask"));
  expect(unanswered.ok ? "" : unanswered.error.message).toBe("operator confirmation required for mcp__files__write");
  expect(ran).toEqual([]);
  expect((await runBuiltinTool(built.value, "mcp__files__write", {}, contextWith("allow"))).ok).toBe(true);
  expect((await runBuiltinTool(built.value, "Custom", {}, contextWith("deny"))).ok).toBe(true);
  expect((await runBuiltinTool(built.value, "Read", "text", contextWith("deny"))).ok).toBe(false);
  expect(ran).toEqual(["mcp__files__write", "Custom"]);
  expect(asked).toEqual(["Read:read", "mcp__files__write:exec", "mcp__files__write:exec"]);
});
