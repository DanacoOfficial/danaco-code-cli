// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/programs/resources.test.ts
// Responsibility:   Testy zdolności zasobów MCP: paginacja wykazu, odczyt treści, szablony, powiadomienie o zmianie oraz narzędzia modelu ListMcpResources, ReadMcpResource i ReadMcpResourceDir z przypadkami błędnymi.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { describe, expect, it } from "bun:test";
import { ok, systemClock } from "@danaco-code-cli/shared/index.ts";
import type { Result } from "@danaco-code-cli/shared/index.ts";
import { resolveConfig } from "@danaco-code-cli/config/index.ts";
import type { McpCallOptions, McpClient, ServerRequestHandler, TransportError } from "@danaco-code-cli/engine/programs/transport-types.ts";
import {
  listAllResources,
  listResourceTemplates,
  listResources,
  onResourcesListChanged,
  readResource,
  resourceTools,
} from "@danaco-code-cli/engine/programs/resources.ts";
import type { McpClientProvider } from "@danaco-code-cli/engine/programs/resources.ts";
import type { ToolContext, ToolDefinition } from "@danaco-code-cli/engine/tools/tool.ts";

type Responder = (method: string, params: unknown, options?: McpCallOptions) => Result<unknown, TransportError> | Promise<Result<unknown, TransportError>>;

function fakeClient(responder: Responder): {
  client: McpClient;
  calls: { method: string; params: unknown; options?: McpCallOptions }[];
  emit(method: string, params: unknown): void;
  handler(method: string): ServerRequestHandler | undefined;
} {
  const notificationHandlers = new Map<string, (params: unknown) => void>();
  const serverHandlers = new Map<string, ServerRequestHandler>();
  const calls: { method: string; params: unknown; options?: McpCallOptions }[] = [];
  const client: McpClient = {
    serverName: "fake",
    capabilities: {},
    initialize: async () => ok({ protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "fake", version: "1" } }),
    request: async (method: string, params?: unknown, options?: McpCallOptions) => {
      calls.push({ method, params, ...(options !== undefined ? { options } : {}) });
      return responder(method, params, options);
    },
    notify: () => {},
    onNotification: (method, handler) => {
      notificationHandlers.set(method, handler);
      return () => notificationHandlers.delete(method);
    },
    handleServerRequest: (method, handler) => {
      serverHandlers.set(method, handler);
      return () => serverHandlers.delete(method);
    },
    closed: false,
    close: () => {},
    diagnostics: () => "fake",
  };
  return {
    client,
    calls,
    emit: (method, params) => notificationHandlers.get(method)?.(params),
    handler: (method) => serverHandlers.get(method),
  };
}

function provider(clients: Record<string, McpClient>): McpClientProvider {
  return { serverNames: () => Object.keys(clients), getClient: (name) => clients[name] };
}

function makeContext(signal?: AbortSignal): ToolContext {
  return {
    config: resolveConfig({}),
    env: {},
    clock: systemClock,
    signal: signal ?? new AbortController().signal,
    cwd: "/tmp",
    session: { dir: "/tmp", id: "test" },
    emit: () => {},
    permission: async () => ({ behavior: "allow" }),
  };
}

function toolByName(tools: ToolDefinition[], name: string): ToolDefinition {
  const tool = tools.find((item) => item.name === name);
  if (tool === undefined) throw new Error(`tool ${name} missing`);
  return tool;
}

describe("resources list/read", () => {
  it("normalizes a single page with next cursor", async () => {
    const { client } = fakeClient(() => ok({ resources: [{ uri: "file:///a", name: "A", mimeType: "text/plain" }, { bad: true }], nextCursor: "p2" }));
    const result = await listResources(client);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.resources).toHaveLength(1);
    expect(result.value.resources[0]?.uri).toBe("file:///a");
    expect(result.value.nextCursor).toBe("p2");
  });

  it("reports a protocol error when resources is not an array", async () => {
    const { client } = fakeClient(() => ok({ resources: "nope" }));
    const result = await listResources(client);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe("protocol");
  });

  it("propagates a transport error from the client", async () => {
    const { client } = fakeClient(() => ({ ok: false, error: { code: "call_timeout", message: "slow" } }));
    const result = await listResources(client);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe("call_timeout");
  });

  it("paginates across all pages", async () => {
    const { client } = fakeClient((_method, params) => {
      const cursor = (params as { cursor?: string }).cursor;
      if (cursor === undefined) return ok({ resources: [{ uri: "file:///1", name: "one" }], nextCursor: "n" });
      return ok({ resources: [{ uri: "file:///2", name: "two" }] });
    });
    const result = await listAllResources(client);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.map((resource) => resource.uri)).toEqual(["file:///1", "file:///2"]);
  });

  it("stops a non-terminating pagination that repeats a cursor", async () => {
    const { client } = fakeClient(() => ok({ resources: [{ uri: "file:///x", name: "x" }], nextCursor: "loop" }));
    const result = await listAllResources(client);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.message).toContain("did not terminate");
  });

  it("reads contents and drops malformed entries", async () => {
    const { client, calls } = fakeClient(() => ok({ contents: [{ uri: "file:///a", text: "hi" }, { nope: 1 }] }));
    const result = await readResource(client, "file:///a");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.contents).toHaveLength(1);
    expect(calls[0]?.params).toEqual({ uri: "file:///a" });
  });

  it("reports a protocol error when read has no contents array", async () => {
    const { client } = fakeClient(() => ok({ nope: true }));
    const result = await readResource(client, "file:///a");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("protocol");
  });

  it("normalizes resource templates", async () => {
    const { client } = fakeClient(() => ok({ resourceTemplates: [{ uriTemplate: "file:///{id}", name: "T" }, { bad: true }] }));
    const result = await listResourceTemplates(client);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.resourceTemplates).toHaveLength(1);
  });

  it("delivers and unsubscribes list-changed notifications", () => {
    const { client, emit } = fakeClient(() => ok({ resources: [] }));
    let hits = 0;
    const off = onResourcesListChanged(client, () => { hits += 1; });
    emit("notifications/resources/list_changed", {});
    off();
    emit("notifications/resources/list_changed", {});
    expect(hits).toBe(1);
  });
});

describe("resource model tools", () => {
  it("lists resources across servers and tags the server name", async () => {
    const alpha = fakeClient(() => ok({ resources: [{ uri: "file:///a", name: "A" }] }));
    const tools = resourceTools(provider({ alpha: alpha.client }));
    const result = await toolByName(tools, "ListMcpResources").run({}, makeContext());
    expect(result.isError).toBeUndefined();
    expect(Array.isArray(result.data)).toBe(true);
    expect((result.data as { server: string }[])[0]?.server).toBe("alpha");
  });

  it("flags an error when every server listing fails", async () => {
    const tools = resourceTools(provider({}));
    const result = await toolByName(tools, "ListMcpResources").run({ server: "missing" }, makeContext());
    expect(result.isError).toBe(true);
    expect(result.text).toContain("not connected");
  });

  it("rejects ReadMcpResource without server and uri", async () => {
    const tools = resourceTools(provider({}));
    const result = await toolByName(tools, "ReadMcpResource").run({ server: "", uri: "" }, makeContext());
    expect(result.isError).toBe(true);
  });

  it("reads a resource and surfaces its text", async () => {
    const alpha = fakeClient(() => ok({ contents: [{ uri: "file:///a", text: "payload" }] }));
    const tools = resourceTools(provider({ alpha: alpha.client }));
    const result = await toolByName(tools, "ReadMcpResource").run({ server: "alpha", uri: "file:///a" }, makeContext());
    expect(result.isError).toBeUndefined();
    expect(result.text).toBe("payload");
  });

  it("surfaces a read failure as a tool error", async () => {
    const alpha = fakeClient(() => ({ ok: false, error: { code: "too_large", message: "big" } }));
    const tools = resourceTools(provider({ alpha: alpha.client }));
    const result = await toolByName(tools, "ReadMcpResource").run({ server: "alpha", uri: "file:///a" }, makeContext());
    expect(result.isError).toBe(true);
    expect(result.text).toContain("resources/read failed");
  });

  it("renders non-text contents as short mentions", async () => {
    const alpha = fakeClient(() => ok({ contents: [{ uri: "file:///b", blob: "QUJD", mimeType: "image/png" }, { uri: "file:///c" }] }));
    const tools = resourceTools(provider({ alpha: alpha.client }));
    const result = await toolByName(tools, "ReadMcpResource").run({ server: "alpha", uri: "file:///b" }, makeContext());
    expect(result.text).toContain("[binary image/png");
    expect(result.text).toContain("[empty file:///c]");
  });

  it("filters ReadMcpResourceDir by URI prefix", async () => {
    const alpha = fakeClient(() => ok({ resources: [{ uri: "file:///dir/a", name: "A" }, { uri: "file:///other", name: "O" }] }));
    const tools = resourceTools(provider({ alpha: alpha.client }));
    const result = await toolByName(tools, "ReadMcpResourceDir").run({ server: "alpha", uri: "file:///dir/" }, makeContext());
    const resources = (result.data as { resources: { uri: string }[] }).resources;
    expect(resources).toHaveLength(1);
    expect(resources[0]?.uri).toBe("file:///dir/a");
  });

  it("passes the abort signal through to the client request", async () => {
    const alpha = fakeClient(() => ok({ resources: [] }));
    const tools = resourceTools(provider({ alpha: alpha.client }));
    const controller = new AbortController();
    await toolByName(tools, "ListMcpResources").run({ server: "alpha" }, makeContext(controller.signal));
    expect(alpha.calls[0]?.options?.signal).toBe(controller.signal);
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
