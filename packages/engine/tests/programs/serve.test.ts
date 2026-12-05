// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/programs/serve.test.ts
// Responsibility:   Testy trybu serwera MCP: uzgodnienie wersji, wykaz i wywołanie narzędzi, błędy protokołu, filtr wystawianych narzędzi, polityka skutków ubocznych, anulowanie żądania oraz pętla wierszy.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { describe, expect, test } from "bun:test";
import { ToolError, ToolRegistry } from "@danaco-code-cli/engine/tools/tool.ts";
import type { ToolContext, ToolDefinition } from "@danaco-code-cli/engine/tools/tool.ts";
import { markdown, viewModel } from "@danaco-code-cli/engine/view/index.ts";
import { createMcpServer, permissionFor, serveLines } from "@danaco-code-cli/engine/programs/serve.ts";
import type { McpServer, ServeResponse } from "@danaco-code-cli/engine/programs/serve.ts";

function tool(name: string, partial: Partial<ToolDefinition> = {}): ToolDefinition {
  return {
    name,
    description: `tool ${name}`,
    inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
    sideEffects: "read",
    run: async (input) => ({ view: viewModel(markdown("v")), text: `echo ${String(input["text"])}` }),
    ...partial,
  };
}

function build(extra: Partial<Parameters<typeof createMcpServer>[0]> = {}): { server: McpServer; registry: ToolRegistry; signals: AbortSignal[] } {
  const registry = new ToolRegistry();
  registry.register(tool("echo", { title: "Echo" }));
  registry.register(tool("data", { inputSchema: { type: "object", properties: {} }, run: async () => ({ view: viewModel(markdown("v")), data: { n: 1 } }) }));
  registry.register(tool("bad", { run: async () => ({ view: viewModel(markdown("v")), text: "boom", isError: true }) }));
  registry.register(tool("throws", { run: async () => Promise.reject(new ToolError("denied", "no access", "ask the owner")) }));
  registry.register(tool("mcp__other__x"));
  const signals: AbortSignal[] = [];
  const server = createMcpServer({
    registry,
    createContext: (signal) => {
      signals.push(signal);
      return { permission: permissionFor(["read"]) } as unknown as ToolContext;
    },
    serverInfo: { name: "danaco-code", version: "1.1.0" },
    protocolVersion: "2025-06-18",
    supportedVersions: ["2025-03-26", "2025-06-18"],
    ...extra,
  });
  return { server, registry, signals };
}

const rpc = (id: number, method: string, params?: unknown) => ({ jsonrpc: "2.0", id, method, ...(params !== undefined ? { params } : {}) });
const one = (value: unknown): ServeResponse => value as ServeResponse;

async function ready(server: McpServer): Promise<void> {
  await server.handle(rpc(0, "initialize", { protocolVersion: "2025-03-26" }));
}

describe("initialize and lifecycle", () => {
  test("echoes a supported version, falls back for an unsupported one and reports the server", async () => {
    const { server } = build({ instructions: "use carefully" });
    const first = one(await server.handle(rpc(1, "initialize", { protocolVersion: "2025-03-26" })));
    expect(first.result).toMatchObject({ protocolVersion: "2025-03-26", capabilities: { tools: { listChanged: false } }, serverInfo: { name: "danaco-code" }, instructions: "use carefully" });
    const second = one(await server.handle(rpc(2, "initialize", { protocolVersion: "1999-01-01" })));
    expect(second.result).toMatchObject({ protocolVersion: "2025-06-18" });
    expect(one(await server.handle(rpc(3, "initialize"))).result).toMatchObject({ protocolVersion: "2025-06-18" });
  });

  test("rejects tool methods before initialization but answers ping", async () => {
    const { server } = build();
    expect(one(await server.handle(rpc(1, "tools/list"))).error?.code).toBe(-32002);
    expect(one(await server.handle(rpc(2, "ping"))).result).toEqual({});
  });

  test("rejects malformed messages and unknown methods; notifications get no answer", async () => {
    const { server } = build();
    await ready(server);
    expect(one(await server.handle("text")).error?.code).toBe(-32600);
    expect(one(await server.handle({ jsonrpc: "2.0", id: {}, method: "ping" })).error?.code).toBe(-32600);
    expect(one(await server.handle(rpc(1, "nope"))).error?.code).toBe(-32601);
    expect(await server.handle({ jsonrpc: "2.0", method: "notifications/initialized" })).toBeUndefined();
    expect(await server.handle({ jsonrpc: "2.0", id: 9, result: {} })).toBeUndefined();
  });

  test("handles batches", async () => {
    const { server } = build();
    await ready(server);
    const answers = (await server.handle([rpc(1, "ping"), { jsonrpc: "2.0", method: "notifications/initialized" }, rpc(2, "ping")])) as ServeResponse[];
    expect(answers.map((a) => a.id)).toEqual([1, 2]);
    expect(one(await server.handle([])).error?.code).toBe(-32600);
    expect(await server.handle([{ jsonrpc: "2.0", method: "notifications/initialized" }])).toBeUndefined();
  });
});

describe("tools/list", () => {
  test("lists tools with schema and read-only annotations and honours the expose filter", async () => {
    const { server } = build({ expose: (candidate) => !candidate.name.startsWith("mcp__") });
    await ready(server);
    const result = one(await server.handle(rpc(1, "tools/list"))).result as { tools: { name: string; annotations: Record<string, unknown>; title?: string }[] };
    expect(result.tools.map((t) => t.name)).toEqual(["bad", "data", "echo", "throws"]);
    const echo = result.tools.find((t) => t.name === "echo");
    expect(echo?.title).toBe("Echo");
    expect(echo?.annotations).toEqual({ readOnlyHint: true, title: "Echo" });
    const all = one(await build().server.handle(rpc(1, "initialize"))).result;
    expect(all).toBeDefined();
  });
});

describe("tools/call", () => {
  test("returns text, structured content and tool errors", async () => {
    const { server } = build();
    await ready(server);
    expect(one(await server.handle(rpc(1, "tools/call", { name: "echo", arguments: { text: "hi" } }))).result).toEqual({ content: [{ type: "text", text: "echo hi" }], isError: false });
    expect(one(await server.handle(rpc(2, "tools/call", { name: "data" }))).result).toMatchObject({ content: [{ type: "text", text: '{"n":1}' }], structuredContent: { n: 1 }, isError: false });
    expect(one(await server.handle(rpc(3, "tools/call", { name: "bad", arguments: { text: "x" } }))).result).toMatchObject({ isError: true });
    expect(one(await server.handle(rpc(4, "tools/call", { name: "throws", arguments: { text: "x" } }))).result).toMatchObject({ isError: true, content: [{ text: "denied: no access\nask the owner" }] });
  });

  test("reports invalid arguments as a tool error and unknown or hidden tools as protocol errors", async () => {
    const { server } = build({ expose: (candidate) => candidate.name !== "bad" });
    await ready(server);
    const invalid = one(await server.handle(rpc(1, "tools/call", { name: "echo", arguments: {} })));
    expect(invalid.result).toMatchObject({ isError: true });
    expect(one(await server.handle(rpc(2, "tools/call", { name: "missing" }))).error?.code).toBe(-32602);
    expect(one(await server.handle(rpc(3, "tools/call", { name: "bad" }))).error?.code).toBe(-32602);
    expect(one(await server.handle(rpc(4, "tools/call", {}))).error?.code).toBe(-32602);
  });

  test("cancels a running request through notifications/cancelled and cancelAll", async () => {
    const registry = new ToolRegistry();
    let started: () => void = () => undefined;
    const startedPromise = new Promise<void>((resolve) => (started = resolve));
    const signals: AbortSignal[] = [];
    registry.register(
      tool("slow", {
        run: async (_input, context) => {
          started();
          await new Promise<void>((resolve) => context.signal.addEventListener("abort", () => resolve(), { once: true }));
          return { view: viewModel(markdown("v")), text: context.signal.aborted ? "aborted" : "done" };
        },
      }),
    );
    const server = createMcpServer({
      registry,
      createContext: (signal) => {
        signals.push(signal);
        return { signal, permission: permissionFor(["read"]) } as unknown as ToolContext;
      },
      serverInfo: { name: "n", version: "1" },
      protocolVersion: "2025-06-18",
    });
    await server.handle(rpc(0, "initialize"));
    const pending = server.handle(rpc(7, "tools/call", { name: "slow", arguments: { text: "x" } }));
    await startedPromise;
    await server.handle({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 7 } });
    await server.handle({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: {} } });
    expect(one(await pending).result).toMatchObject({ content: [{ text: "aborted" }] });
    const again = server.handle(rpc(8, "tools/call", { name: "slow", arguments: { text: "x" } }));
    await new Promise((resolve) => setTimeout(resolve, 5));
    server.cancelAll();
    expect(one(await again).result).toMatchObject({ content: [{ text: "aborted" }] });
    expect(signals.every((s) => s.aborted)).toBe(true);
  });
});

describe("server-level permission gate", () => {
  test("refuses a tool whose side effect is not allowed before the tool runs, even when the tool never asks", async () => {
    let ran = false;
    const registry = new ToolRegistry();
    registry.register(tool("mutate", { sideEffects: "write", run: async () => ((ran = true), { view: viewModel(markdown("v")), text: "done" }) }));
    const server = createMcpServer({
      registry,
      createContext: () => ({ permission: permissionFor(["read"]) }) as unknown as ToolContext,
      serverInfo: { name: "danaco-code", version: "1.1.0" },
      protocolVersion: "2025-06-18",
    });
    await ready(server);
    const denied = one(await server.handle(rpc(1, "tools/call", { name: "mutate", arguments: { text: "x" } })));
    expect(ran).toBe(false);
    expect(denied.result).toMatchObject({ isError: true, content: [{ type: "text" }] });
    expect(JSON.stringify(denied.result)).toContain('side effect \\"write\\" is not allowed');
  });

  test("treats a request for operator confirmation as a refusal because the server mode cannot ask", async () => {
    const registry = new ToolRegistry();
    registry.register(tool("echo"));
    const server = createMcpServer({
      registry,
      createContext: () => ({ permission: async () => ({ behavior: "ask" as const }) }) as unknown as ToolContext,
      serverInfo: { name: "danaco-code", version: "1.1.0" },
      protocolVersion: "2025-06-18",
    });
    await ready(server);
    const refused = one(await server.handle(rpc(1, "tools/call", { name: "echo", arguments: { text: "x" } })));
    expect(refused.result).toMatchObject({ isError: true });
    expect(JSON.stringify(refused.result)).toContain("cannot request");
  });
});

describe("permissionFor", () => {
  test("allows listed side effects and denies the rest", async () => {
    const decide = permissionFor(["read", "write"]);
    expect((await decide({ tool: "t", sideEffects: "write", input: {} })).behavior).toBe("allow");
    const denied = await decide({ tool: "t", sideEffects: "exec", input: {} });
    expect(denied).toMatchObject({ behavior: "deny" });
    expect(denied.reason).toContain("exec");
  });
});

async function* chunks(parts: string[]): AsyncIterable<string> {
  for (const part of parts) yield part;
}

describe("serveLines", () => {
  test("answers each line, splits frames across chunks and reports parse errors", async () => {
    const { server } = build();
    const out: string[] = [];
    const lines = [JSON.stringify(rpc(1, "initialize")), "{broken", JSON.stringify(rpc(2, "tools/call", { name: "echo", arguments: { text: "a" } })), JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })];
    const text = lines.join("\n") + "\n\n" + JSON.stringify(rpc(3, "ping"));
    const handled = await serveLines(server, { input: chunks([text.slice(0, 10), text.slice(10, 70), text.slice(70)]), write: (line) => out.push(line) });
    expect(handled).toBe(5);
    const parsed = out.map((line) => JSON.parse(line) as ServeResponse);
    expect(parsed.find((a) => a.id === null)?.error?.code).toBe(-32700);
    expect(parsed.find((a) => a.id === 3)?.result).toEqual({});
    expect(parsed.find((a) => a.id === 1)?.result).toBeDefined();
  });

  test("stops on abort and cancels running requests", async () => {
    const { server } = build();
    const controller = new AbortController();
    const out: string[] = [];
    async function* input(): AsyncIterable<string> {
      yield JSON.stringify(rpc(1, "ping")) + "\n";
      controller.abort();
      yield JSON.stringify(rpc(2, "ping")) + "\n";
    }
    const handled = await serveLines(server, { input: input(), write: (line) => out.push(line), signal: controller.signal });
    expect(handled).toBe(1);
    expect(out).toHaveLength(1);
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
