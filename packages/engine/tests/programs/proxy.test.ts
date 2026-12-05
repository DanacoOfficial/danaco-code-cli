// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/programs/proxy.test.ts
// Responsibility:   Testy abstrakcji proxy łączników: maszyna stanu połączenia (uwierzytelnienie, przełączenie), transport proxy nad wstrzykniętym transportem wewnętrznym oraz ponowne połączenie z limitem prób.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { err, ok, systemClock, unwrap } from "@danaco-code-cli/shared/index.ts";
import type { Result } from "@danaco-code-cli/shared/index.ts";
import { ProxyConnection, createProxyChannel, createProxyTransport, resolveProxyUrl } from "@danaco-code-cli/engine/programs/proxy.ts";
import type { InnerTransportFactory, ProxyEvent } from "@danaco-code-cli/engine/programs/proxy.ts";
import type { JsonRpcMessage, McpTransport, NetworkPort, NetworkTransportSpec, TransportDeps, TransportError, TransportHandlers, TransportKind, TransportLimits } from "@danaco-code-cli/engine/programs/transport-types.ts";

const limits: TransportLimits = { connectTimeoutMs: 1000, callTimeoutMs: 1000, maxOutputBytes: 1_000_000 };
const network: NetworkPort = {
  fetch: async () => {
    throw new Error("direct network not used by the proxy transport");
  },
  connectWebSocket: async () => {
    throw new Error("direct network not used by the proxy transport");
  },
};
const deps: TransportDeps = { limits, network, clock: systemClock };

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

class FakeInner implements McpTransport {
  readonly kind: TransportKind = "streamable-http";
  handlers: TransportHandlers | undefined;
  readonly sent: JsonRpcMessage[] = [];
  #closed = false;
  readonly #openResult: Result<void, TransportError>;

  constructor(openResult: Result<void, TransportError>) {
    this.#openResult = openResult;
  }

  async open(handlers: TransportHandlers): Promise<Result<void, TransportError>> {
    this.handlers = handlers;
    return this.#openResult;
  }

  async send(message: JsonRpcMessage): Promise<Result<void, TransportError>> {
    if (this.#closed) return err({ code: "closed", message: "inner closed" });
    this.sent.push(message);
    return ok(undefined);
  }

  close(): void {
    this.#closed = true;
  }

  get closed(): boolean {
    return this.#closed;
  }

  diagnostics(): string {
    return "fake inner transport";
  }

  drop(reason: string): void {
    this.handlers?.closed({ reason });
  }
}

type Plan = { build: "ok"; open: Result<void, TransportError> } | { build: "err"; error: TransportError };

function planFactory(plans: Plan[], created: FakeInner[], specs: NetworkTransportSpec[]): InnerTransportFactory {
  let index = 0;
  return (spec, _deps) => {
    specs.push(spec);
    const plan = plans[index] ?? { build: "ok", open: ok(undefined) };
    index += 1;
    if (plan.build === "err") return err(plan.error);
    const inner = new FakeInner(plan.open);
    created.push(inner);
    return ok(inner);
  };
}

test("resolveProxyUrl trims a configured address and rejects an empty or missing one", () => {
  expect(unwrap(resolveProxyUrl("  https://proxy.example/mcp  "))).toBe("https://proxy.example/mcp");
  expect(resolveProxyUrl(undefined).ok).toBe(false);
  expect(resolveProxyUrl("   ").ok).toBe(false);
});

test("the proxy transport opens its inner transport at the configured address and reaches the ready state", async () => {
  const created: FakeInner[] = [];
  const specs: NetworkTransportSpec[] = [];
  const events: ProxyEvent[] = [];
  const channel = unwrap(
    createProxyChannel({ kind: "proxy", url: "https://proxy.example/mcp", displayName: "gate" }, deps, {
      inner: planFactory([], created, specs),
      sink: (event) => events.push(event),
    }),
  );
  expect((await channel.transport.open({ message: () => {}, closed: () => {} })).ok).toBe(true);
  expect(specs[0]).toEqual({ kind: "streamable-http", url: "https://proxy.example/mcp", displayName: "gate" });
  expect(channel.connection.state).toBe("ready");
  expect(events.map((event) => event.kind)).toEqual(["connecting", "ready"]);
  expect((await channel.transport.send({ jsonrpc: "2.0", id: 1, method: "ping" })).ok).toBe(true);
  expect(created[0]?.sent).toEqual([{ jsonrpc: "2.0", id: 1, method: "ping" }]);
  channel.transport.close();
  expect(created[0]?.closed).toBe(true);
  expect(channel.connection.state).toBe("closed");
});

test("creating a proxy channel rejects a non-proxy spec and an empty url", () => {
  const created: FakeInner[] = [];
  const specs: NetworkTransportSpec[] = [];
  const wrong = createProxyChannel({ kind: "sdk", url: "x" } as unknown as { kind: "proxy"; url: string }, deps, { inner: planFactory([], created, specs) });
  expect(wrong.ok).toBe(false);
  const empty = createProxyChannel({ kind: "proxy", url: "" }, deps, { inner: planFactory([], created, specs) });
  expect(empty.ok).toBe(false);
  if (!empty.ok) expect(empty.error.code).toBe("config");
});

test("a failure to build or open the inner transport fails the proxy open and the connection", async () => {
  const buildEvents: ProxyEvent[] = [];
  const buildFail = createProxyTransport({ kind: "proxy", url: "https://proxy.example/mcp" }, deps, {
    inner: planFactory([{ build: "err", error: { code: "network", message: "dns" } }], [], []),
    sink: (event) => buildEvents.push(event),
  });
  const built = unwrap(buildFail);
  const openBuild = await built.open({ message: () => {}, closed: () => {} });
  expect(openBuild.ok).toBe(false);
  if (!openBuild.ok) expect(openBuild.error.code).toBe("network");
  expect(buildEvents.map((event) => event.kind)).toEqual(["connecting", "failed"]);

  const openEvents: ProxyEvent[] = [];
  const openFail = unwrap(
    createProxyChannel({ kind: "proxy", url: "https://proxy.example/mcp" }, deps, {
      inner: planFactory([{ build: "ok", open: err({ code: "unauthorized", message: "401", httpStatus: 401 }) }], [], []),
      sink: (event) => openEvents.push(event),
    }),
  );
  const openResult = await openFail.transport.open({ message: () => {}, closed: () => {} });
  expect(openResult.ok).toBe(false);
  if (!openResult.ok) expect(openResult.error.code).toBe("unauthorized");
  expect(openFail.connection.state).toBe("failed");
  expect(openEvents.map((event) => event.kind)).toEqual(["connecting", "failed"]);
});

test("an inner drop within the reconnect budget rebuilds the inner transport and returns to ready", async () => {
  const created: FakeInner[] = [];
  const specs: NetworkTransportSpec[] = [];
  const events: ProxyEvent[] = [];
  const channel = unwrap(
    createProxyChannel({ kind: "proxy", url: "https://proxy.example/mcp" }, deps, {
      inner: planFactory([{ build: "ok", open: ok(undefined) }, { build: "ok", open: ok(undefined) }], created, specs),
      sink: (event) => events.push(event),
      maxReconnects: 1,
    }),
  );
  await channel.transport.open({ message: () => {}, closed: () => {} });
  created[0]?.drop("socket reset");
  await flush();
  expect(created).toHaveLength(2);
  expect(channel.connection.state).toBe("ready");
  const reconnect = events.find((event) => event.kind === "reconnect");
  expect(reconnect).toEqual({ kind: "reconnect", attempt: 1, detail: "socket reset" });
});

test("an inner drop with no budget left fails the connection and forwards one closed event to the client", async () => {
  const created: FakeInner[] = [];
  let clientClosed = 0;
  const channel = unwrap(
    createProxyChannel({ kind: "proxy", url: "https://proxy.example/mcp" }, deps, {
      inner: planFactory([{ build: "ok", open: ok(undefined) }], created, []),
      maxReconnects: 0,
    }),
  );
  await channel.transport.open({ message: () => {}, closed: () => (clientClosed += 1) });
  created[0]?.drop("socket reset");
  await flush();
  expect(created).toHaveLength(1);
  expect(channel.connection.state).toBe("failed");
  expect(clientClosed).toBe(1);
});

test("a reconnect whose reopen fails fails the connection and forwards closed", async () => {
  const created: FakeInner[] = [];
  let clientClosed = 0;
  const channel = unwrap(
    createProxyChannel({ kind: "proxy", url: "https://proxy.example/mcp" }, deps, {
      inner: planFactory([{ build: "ok", open: ok(undefined) }, { build: "err", error: { code: "network", message: "still down" } }], created, []),
      maxReconnects: 1,
    }),
  );
  await channel.transport.open({ message: () => {}, closed: () => (clientClosed += 1) });
  created[0]?.drop("socket reset");
  await flush();
  expect(channel.connection.state).toBe("failed");
  expect(clientClosed).toBe(1);
});

test("switching the proxy address changes the target used for the next reconnect", async () => {
  const created: FakeInner[] = [];
  const specs: NetworkTransportSpec[] = [];
  const channel = unwrap(
    createProxyChannel({ kind: "proxy", url: "https://old.example/mcp" }, deps, {
      inner: planFactory([{ build: "ok", open: ok(undefined) }, { build: "ok", open: ok(undefined) }], created, specs),
      maxReconnects: 1,
    }),
  );
  await channel.transport.open({ message: () => {}, closed: () => {} });
  expect(channel.connection.switchTo("https://new.example/mcp")).toBe(true);
  expect(channel.connection.url).toBe("https://new.example/mcp");
  created[0]?.drop("switch");
  await flush();
  expect(specs[1]?.url).toBe("https://new.example/mcp");
});

test("the proxy transport refuses a second open, a send before open, and a send after close", async () => {
  const channel = unwrap(
    createProxyChannel({ kind: "proxy", url: "https://proxy.example/mcp" }, deps, {
      inner: planFactory([{ build: "ok", open: ok(undefined) }], [], []),
    }),
  );
  const early = await channel.transport.send({ jsonrpc: "2.0", id: 1, method: "ping" });
  expect(early.ok).toBe(false);
  expect(channel.transport.closed).toBe(false);
  await channel.transport.open({ message: () => {}, closed: () => {} });
  const again = await channel.transport.open({ message: () => {}, closed: () => {} });
  expect(again.ok).toBe(false);
  expect(channel.transport.diagnostics()).toContain("state=ready");
  channel.transport.close();
  expect(channel.transport.closed).toBe(true);
  const afterClose = await channel.transport.send({ jsonrpc: "2.0", id: 2, method: "ping" });
  expect(afterClose.ok).toBe(false);
  if (!afterClose.ok) expect(afterClose.error.code).toBe("closed");
});

test("createProxyTransport returns the channel error when the address is not a proxy or is empty", () => {
  const empty = createProxyTransport({ kind: "proxy", url: "" }, deps, { inner: planFactory([], [], []) });
  expect(empty.ok).toBe(false);
  if (!empty.ok) expect(empty.error.code).toBe("config");
});

test("the connection state machine drives the auth lifecycle and rejects invalid transitions", () => {
  const events: ProxyEvent[] = [];
  const connection = new ProxyConnection("https://proxy.example/mcp", (event) => events.push(event));
  expect(connection.markReady()).toBe(false);
  expect(connection.beginAuth()).toBe(true);
  expect(connection.completeAuth(true)).toBe(true);
  expect(connection.markReady()).toBe(true);
  expect(connection.state).toBe("ready");
  expect(connection.reconnect()).toBe(true);
  expect(connection.reconnectAttempts).toBe(1);
  expect(connection.markReady()).toBe(true);
  expect(connection.reconnectAttempts).toBe(0);
  connection.close("done");
  expect(connection.close.bind(connection, "again")).not.toThrow();
  expect(connection.switchTo("https://other")).toBe(false);
  expect(connection.beginAuth()).toBe(false);
  expect(events.map((event) => event.kind)).toEqual(["auth-start", "auth-end", "ready", "reconnect", "ready", "closed"]);
});

test("completing auth with a failure moves the connection to the failed state", () => {
  const events: ProxyEvent[] = [];
  const connection = new ProxyConnection("https://proxy.example/mcp", (event) => events.push(event));
  connection.beginAuth();
  expect(connection.completeAuth(false)).toBe(true);
  expect(connection.state).toBe("failed");
  expect(events).toContainEqual({ kind: "auth-end", ok: false });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
