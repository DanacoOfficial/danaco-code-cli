// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/programs/transport-sdk.test.ts
// Responsibility:   Testy transportu sdk: pełna wymiana wiadomości z serwerem in-process, rejestr serwerów oraz ścieżki błędne i wrogie (brak rejestru, nieznany serwer, wysyłka przed otwarciem i po zamknięciu).
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { ok, systemClock, unwrap } from "@danaco-code-cli/shared/index.ts";
import { createInProcessRegistry, createInProcessServer, createSdkTransport } from "@danaco-code-cli/engine/programs/transport-sdk.ts";
import type { InProcessRegistry, InProcessServer, JsonRpcMessage, NetworkPort, TransportDeps, TransportHandlers, TransportLimits } from "@danaco-code-cli/engine/programs/transport-types.ts";

const limits: TransportLimits = { connectTimeoutMs: 1000, callTimeoutMs: 1000, maxOutputBytes: 1_000_000 };
const network: NetworkPort = {
  fetch: async () => {
    throw new Error("network not used in sdk transport");
  },
  connectWebSocket: async () => {
    throw new Error("network not used in sdk transport");
  },
};

function deps(inProcess?: InProcessRegistry): TransportDeps {
  return inProcess === undefined ? { limits, network, clock: systemClock } : { limits, network, clock: systemClock, inProcess };
}

function sink(received: JsonRpcMessage[]): TransportHandlers {
  return { message: (message) => received.push(message), closed: () => {} };
}

function pingServer(name: string): InProcessServer {
  return createInProcessServer({
    name,
    onMessage: (message, reply) => {
      if ("method" in message && "id" in message && message.method === "ping") reply({ jsonrpc: "2.0", id: message.id, result: { pong: true } });
    },
  });
}

test("the sdk transport carries a request to the in-process server and the reply back to the client", async () => {
  const registry = createInProcessRegistry();
  registry.register(pingServer("calc"));
  const transport = unwrap(createSdkTransport({ kind: "sdk", serverId: "calc" }, deps(registry)));
  const received: JsonRpcMessage[] = [];
  expect((await transport.open(sink(received))).ok).toBe(true);
  expect((await transport.send({ jsonrpc: "2.0", id: 7, method: "ping" })).ok).toBe(true);
  expect(received).toEqual([{ jsonrpc: "2.0", id: 7, result: { pong: true } }]);
  expect(transport.closed).toBe(false);
  expect(transport.diagnostics()).toContain("server=calc");
  transport.close();
});

test("building an sdk transport without a registry, for an unknown server, or from a wrong spec fails as config", () => {
  const noRegistry = createSdkTransport({ kind: "sdk", serverId: "calc" }, deps());
  expect(noRegistry.ok).toBe(false);
  if (!noRegistry.ok) expect(noRegistry.error.code).toBe("config");
  const registry = createInProcessRegistry();
  const unknown = createSdkTransport({ kind: "sdk", serverId: "missing" }, deps(registry));
  expect(unknown.ok).toBe(false);
  if (!unknown.ok) expect(unknown.error.message).toContain("missing");
  const wrong = createSdkTransport({ kind: "stdio", serverId: "calc" } as unknown as { kind: "sdk"; serverId: string }, deps(registry));
  expect(wrong.ok).toBe(false);
});

test("the sdk transport refuses a second open and refuses sends before open", async () => {
  const registry = createInProcessRegistry();
  registry.register(pingServer("calc"));
  const transport = unwrap(createSdkTransport({ kind: "sdk", serverId: "calc" }, deps(registry)));
  const early = await transport.send({ jsonrpc: "2.0", id: 1, method: "ping" });
  expect(early.ok).toBe(false);
  if (!early.ok) expect(early.error.code).toBe("config");
  expect((await transport.open(sink([]))).ok).toBe(true);
  const again = await transport.open(sink([]));
  expect(again.ok).toBe(false);
  if (!again.ok) expect(again.error.code).toBe("config");
  transport.close();
});

test("after close the sdk transport rejects sends and a new open with closed errors and emits one closed event", async () => {
  const registry = createInProcessRegistry();
  registry.register(pingServer("calc"));
  const transport = unwrap(createSdkTransport({ kind: "sdk", serverId: "calc" }, deps(registry)));
  let closedCount = 0;
  await transport.open({ message: () => {}, closed: () => (closedCount += 1) });
  transport.close();
  transport.close();
  expect(closedCount).toBe(1);
  expect(transport.closed).toBe(true);
  const send = await transport.send({ jsonrpc: "2.0", id: 2, method: "ping" });
  expect(send.ok).toBe(false);
  if (!send.ok) expect(send.error.code).toBe("closed");
  const reopen = await transport.open(sink([]));
  expect(reopen.ok).toBe(false);
  if (!reopen.ok) expect(reopen.error.code).toBe("closed");
});

test("a server that throws on delivery turns the send into a protocol error", async () => {
  const registry = createInProcessRegistry();
  registry.register(createInProcessServer({ name: "faulty", onMessage: () => { throw new Error("delivery failed"); } }));
  const transport = unwrap(createSdkTransport({ kind: "sdk", serverId: "faulty" }, deps(registry)));
  await transport.open(sink([]));
  const send = await transport.send({ jsonrpc: "2.0", id: 3, method: "ping" });
  expect(send.ok).toBe(false);
  if (!send.ok) expect(send.error.code).toBe("protocol");
  transport.close();
});

test("messages pushed by a server after the transport closed are ignored", async () => {
  let sinkFn: ((message: JsonRpcMessage) => void) | undefined;
  let serverClosed = false;
  const manual: InProcessServer = {
    name: "late",
    connect: (cb) => {
      sinkFn = cb;
      return ok(undefined);
    },
    deliver: () => {},
    close: () => {
      serverClosed = true;
    },
  };
  const registry = createInProcessRegistry();
  registry.register(manual);
  const transport = unwrap(createSdkTransport({ kind: "sdk", serverId: "late" }, deps(registry)));
  const received: JsonRpcMessage[] = [];
  await transport.open(sink(received));
  transport.close();
  expect(serverClosed).toBe(true);
  sinkFn?.({ jsonrpc: "2.0", id: 9, result: {} });
  expect(received).toEqual([]);
});

test("the registry rejects a duplicate name and lists registered servers", () => {
  const registry = createInProcessRegistry();
  expect(registry.register(pingServer("calc")).ok).toBe(true);
  const duplicate = registry.register(pingServer("calc"));
  expect(duplicate.ok).toBe(false);
  if (!duplicate.ok) expect(duplicate.error.code).toBe("config");
  expect(registry.names()).toEqual(["calc"]);
  expect(registry.get("calc")?.name).toBe("calc");
  expect(registry.get("none")).toBeUndefined();
});

test("an in-process server accepts one connection, refuses a second, and stops replying once closed", () => {
  const server = pingServer("calc");
  const first: JsonRpcMessage[] = [];
  expect(server.connect((message) => first.push(message)).ok).toBe(true);
  const second = server.connect(() => {});
  expect(second.ok).toBe(false);
  if (!second.ok) expect(second.error.code).toBe("config");
  server.deliver({ jsonrpc: "2.0", id: 1, method: "ping" });
  expect(first).toEqual([{ jsonrpc: "2.0", id: 1, result: { pong: true } }]);
  server.close();
  server.deliver({ jsonrpc: "2.0", id: 2, method: "ping" });
  expect(first).toHaveLength(1);
  const afterClose = server.connect(() => {});
  expect(afterClose.ok).toBe(false);
  if (!afterClose.ok) expect(afterClose.error.code).toBe("closed");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
