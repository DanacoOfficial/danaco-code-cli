// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/programs/client.test.ts
// Responsibility:   Testy klienta MCP: korelacja żądań z odpowiedziami po identyfikatorze, inicjalizacja, mapowanie błędów, limit rozmiaru wyniku, obsługa powiadomień i żądań serwera, limit czasu, przerwanie oraz zamknięcie połączenia.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { ok, err } from "@danaco-code-cli/shared/index.ts";
import type { Result } from "@danaco-code-cli/shared/index.ts";
import { createMcpClient, byteLength } from "@danaco-code-cli/engine/programs/client.ts";
import type {
  JsonRpcMessage,
  NetworkPort,
  TransportDeps,
  TransportError,
  TransportHandlers,
  McpTransport,
} from "@danaco-code-cli/engine/programs/transport-types.ts";

const network: NetworkPort = {
  fetch: async () => {
    throw new Error("network is not used in the client test");
  },
  connectWebSocket: async () => err({ code: "network", message: "no socket" } as TransportError),
};

function fakeClock() {
  const timers: { cb: () => void }[] = [];
  const clock = {
    now: () => 0,
    monotonicNow: () => 0,
    setTimeout: (cb: () => void) => {
      const entry = { cb };
      timers.push(entry);
      return () => {
        const index = timers.indexOf(entry);
        if (index >= 0) timers.splice(index, 1);
      };
    },
  };
  return { clock, fire: () => timers.splice(0).forEach((entry) => entry.cb()), pending: () => timers.length };
}

class FakeTransport implements McpTransport {
  readonly kind = "sdk" as const;
  closed = false;
  sent: JsonRpcMessage[] = [];
  openResult: Result<void, TransportError> = ok(undefined);
  sendResult: Result<void, TransportError> = ok(undefined);
  #handlers: TransportHandlers | undefined;
  async open(handlers: TransportHandlers): Promise<Result<void, TransportError>> {
    this.#handlers = handlers;
    return this.openResult;
  }
  async send(message: JsonRpcMessage): Promise<Result<void, TransportError>> {
    this.sent.push(message);
    return this.sendResult;
  }
  close(): void {
    this.closed = true;
  }
  diagnostics(): string {
    return "fake";
  }
  deliver(message: JsonRpcMessage): void {
    this.#handlers?.message(message);
  }
  drop(reason: string): void {
    this.#handlers?.closed({ reason });
  }
}

function deps(maxOutputBytes = 0, callTimeoutMs = 1000): TransportDeps {
  const { clock } = fakeClock();
  return { limits: { connectTimeoutMs: 0, callTimeoutMs, maxOutputBytes }, network, clock };
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

test("byteLength measures UTF-8 bytes and treats undefined as empty", () => {
  expect(byteLength(undefined)).toBe(0);
  expect(byteLength({ a: 1 })).toBe(7);
  expect(byteLength("ą")).toBe(4);
});

test("a request is correlated to its response by id and returns the result", async () => {
  const transport = new FakeTransport();
  const client = createMcpClient("fake", transport, deps());
  const promise = client.request("tools/list", { cursor: "a" });
  await tick();
  const request = transport.sent.at(-1) as { id: number; method: string };
  expect(request.method).toBe("tools/list");
  transport.deliver({ jsonrpc: "2.0", id: request.id, result: { tools: [] } });
  const result = await promise;
  expect(result.ok).toBe(true);
  if (result.ok) expect(result.value).toEqual({ tools: [] });
});

test("initialize stores the server capabilities and notifies initialized", async () => {
  const transport = new FakeTransport();
  const client = createMcpClient("fake", transport, deps());
  const promise = client.initialize();
  await tick();
  const request = transport.sent.find((message) => "method" in message && message.method === "initialize") as { id: number };
  transport.deliver({ jsonrpc: "2.0", id: request.id, result: { protocolVersion: "x", capabilities: { tools: { listChanged: true } }, serverInfo: { name: "s", version: "1" } } });
  const result = await promise;
  expect(result.ok).toBe(true);
  expect(client.capabilities.tools?.listChanged).toBe(true);
  expect(transport.sent.some((message) => "method" in message && message.method === "notifications/initialized")).toBe(true);
});

test("a JSON-RPC error answer maps to a protocol transport error", async () => {
  const transport = new FakeTransport();
  const client = createMcpClient("fake", transport, deps());
  const promise = client.request("tools/call");
  await tick();
  const request = transport.sent.at(-1) as { id: number };
  transport.deliver({ jsonrpc: "2.0", id: request.id, error: { code: -32000, message: "boom" } });
  const result = await promise;
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error.code).toBe("protocol");
});

test("a result larger than the byte limit is rejected as too_large", async () => {
  const transport = new FakeTransport();
  const client = createMcpClient("fake", transport, deps(10));
  const promise = client.request("tools/call");
  await tick();
  const request = transport.sent.at(-1) as { id: number };
  transport.deliver({ jsonrpc: "2.0", id: request.id, result: { text: "a very long string beyond the limit" } });
  const result = await promise;
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error.code).toBe("too_large");
});

test("notifications reach the registered handler until it is removed", async () => {
  const transport = new FakeTransport();
  const client = createMcpClient("fake", transport, deps());
  const seen: unknown[] = [];
  const off = client.onNotification("notifications/tools/list_changed", (params) => seen.push(params));
  void client.request("ping");
  await tick();
  transport.deliver({ jsonrpc: "2.0", method: "notifications/tools/list_changed", params: { n: 1 } });
  off();
  transport.deliver({ jsonrpc: "2.0", method: "notifications/tools/list_changed", params: { n: 2 } });
  expect(seen).toEqual([{ n: 1 }]);
});

test("a server request is answered by its handler, and an unknown one yields method-not-found", async () => {
  const transport = new FakeTransport();
  const client = createMcpClient("fake", transport, deps());
  void client.request("ping");
  await tick();
  const off = client.handleServerRequest("roots/list", async () => ok({ roots: [] }));
  transport.deliver({ jsonrpc: "2.0", id: 99, method: "roots/list" });
  await tick();
  const answer = transport.sent.find((message) => "id" in message && message.id === 99) as { result?: unknown };
  expect(answer.result).toEqual({ roots: [] });
  off();
  transport.deliver({ jsonrpc: "2.0", id: 101, method: "roots/list" });
  await tick();
  const removed = transport.sent.find((message) => "id" in message && message.id === 101) as { error?: { code: number } };
  expect(removed.error?.code).toBe(-32601);
  const failing = client.handleServerRequest("elicitation/create", async () => err({ code: -32001, message: "declined" }));
  transport.deliver({ jsonrpc: "2.0", id: 102, method: "elicitation/create" });
  await tick();
  const declined = transport.sent.find((message) => "id" in message && message.id === 102) as { error?: { code: number } };
  expect(declined.error?.code).toBe(-32001);
  failing();
  transport.deliver({ jsonrpc: "2.0", id: 100, method: "sampling/createMessage" });
  await tick();
  const refused = transport.sent.find((message) => "id" in message && message.id === 100) as { error?: { code: number } };
  expect(refused.error?.code).toBe(-32601);
});

test("a server request handler that throws is answered with a JSON-RPC internal error", async () => {
  const transport = new FakeTransport();
  const client = createMcpClient("fake", transport, deps());
  void client.request("ping");
  await tick();
  client.handleServerRequest("roots/list", async () => {
    throw new Error("handler failure");
  });
  transport.deliver({ jsonrpc: "2.0", id: 77, method: "roots/list" });
  await tick();
  const answer = transport.sent.find((message) => "id" in message && message.id === 77) as { error?: { code: number; message: string } };
  expect(answer.error?.code).toBe(-32603);
  expect(answer.error?.message).toContain("handler failure");
});

test("a request without an answer times out on the injected clock", async () => {
  const timers = fakeClock();
  const client = createMcpClient("fake", new FakeTransport(), { limits: { connectTimeoutMs: 0, callTimeoutMs: 500, maxOutputBytes: 0 }, network, clock: timers.clock });
  const promise = client.request("tools/list");
  await tick();
  expect(timers.pending()).toBe(1);
  timers.fire();
  const result = await promise;
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error.code).toBe("call_timeout");
});

test("an already aborted signal fails the request before it is sent", async () => {
  const transport = new FakeTransport();
  const client = createMcpClient("fake", transport, deps());
  const controller = new AbortController();
  controller.abort();
  const result = await client.request("tools/list", undefined, { signal: controller.signal });
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error.code).toBe("closed");
});

test("a failure to open or send the transport surfaces as a transport error", async () => {
  const openFail = new FakeTransport();
  openFail.openResult = err({ code: "connect_timeout", message: "no open" });
  const failing = createMcpClient("fake", openFail, deps());
  const openResult = await failing.request("tools/list");
  expect(openResult.ok).toBe(false);
  if (!openResult.ok) expect(openResult.error.code).toBe("connect_timeout");
  const sendFail = new FakeTransport();
  sendFail.sendResult = err({ code: "network", message: "no send" });
  const client = createMcpClient("fake", sendFail, deps());
  const sendResult = await client.request("tools/list");
  expect(sendResult.ok).toBe(false);
  if (!sendResult.ok) expect(sendResult.error.code).toBe("network");
});

test("closing the client rejects pending requests and reports closed", async () => {
  const transport = new FakeTransport();
  const client = createMcpClient("fake", transport, deps());
  const promise = client.request("tools/list");
  await tick();
  client.close();
  const result = await promise;
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error.code).toBe("closed");
  expect(client.closed).toBe(true);
  expect(transport.closed).toBe(true);
  expect(client.diagnostics()).toBe("fake");
});

test("a dropped transport connection rejects pending requests as closed", async () => {
  const transport = new FakeTransport();
  const client = createMcpClient("fake", transport, deps());
  const promise = client.request("tools/list");
  await tick();
  transport.drop("server gone");
  const result = await promise;
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error.message).toContain("server gone");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
