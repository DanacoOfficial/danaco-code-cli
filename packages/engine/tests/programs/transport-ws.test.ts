// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/programs/transport-ws.test.ts
// Responsibility:   Testy transportu WebSocket: nawiązanie połączenia z limitem czasu, ramkowanie wiadomości, podtrzymanie łącza pingiem, wznowienie po zerwaniu oraz przypadki błędne (błąd portu, odrzucenie obietnicy połączenia, zbyt duża ramka, wyczerpanie prób ponowienia, wysyłka po zamknięciu).
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { err, ok } from "@danaco-code-cli/shared/index.ts";
import type { Clock, Result } from "@danaco-code-cli/shared/index.ts";
import { createWsTransport } from "@danaco-code-cli/engine/programs/transport-ws.ts";
import type {
  JsonRpcMessage,
  NetworkPort,
  TransportClosed,
  TransportDeps,
  TransportError,
  TransportHandlers,
  TransportLimits,
  WebSocketPort,
} from "@danaco-code-cli/engine/programs/transport-types.ts";

function tick(times = 3): Promise<void> {
  return new Promise((resolve) => {
    let n = times;
    const step = (): void => {
      n -= 1;
      if (n <= 0) resolve();
      else setTimeout(step, 0);
    };
    setTimeout(step, 0);
  });
}

interface FakeClock {
  clock: Clock;
  advance(ms: number): void;
  pending(): number;
}

function fakeClock(): FakeClock {
  let now = 0;
  let seq = 0;
  const timers: { id: number; at: number; cb: () => void }[] = [];
  const clock: Clock = {
    now: () => now,
    monotonicNow: () => now,
    setTimeout(cb, ms) {
      const id = ++seq;
      timers.push({ id, at: now + ms, cb });
      return () => {
        const i = timers.findIndex((t) => t.id === id);
        if (i >= 0) timers.splice(i, 1);
      };
    },
  };
  return {
    clock,
    advance(ms: number) {
      now += ms;
      const due = timers.filter((t) => t.at <= now).sort((a, b) => a.at - b.at);
      for (const t of due) {
        const i = timers.indexOf(t);
        if (i >= 0) timers.splice(i, 1);
        t.cb();
      }
    },
    pending: () => timers.length,
  };
}

interface MockSocket {
  port: WebSocketPort;
  sent: string[];
  emit(data: string): void;
  drop(reason: string): void;
  closedWith(): { code: number | undefined; reason: string | undefined } | undefined;
}

function mockSocket(sendThrows = false): MockSocket {
  let onMessage: ((data: string) => void) | undefined;
  let onClose: ((event: TransportClosed) => void) | undefined;
  const sent: string[] = [];
  let closedWith: { code: number | undefined; reason: string | undefined } | undefined;
  return {
    sent,
    port: {
      send: (data) => {
        if (sendThrows) throw new Error("gniazdo niedostępne");
        sent.push(data);
      },
      close: (code, reason) => {
        closedWith = { code, reason };
      },
      onMessage: (handler) => {
        onMessage = handler;
      },
      onClose: (handler) => {
        onClose = handler;
      },
    },
    emit: (data) => onMessage?.(data),
    drop: (reason) => onClose?.({ reason }),
    closedWith: () => closedWith,
  };
}

interface Net {
  port: NetworkPort;
  calls: { url: string; protocols: string[]; headers: Record<string, string> }[];
  setWs(handler: (call: number) => Promise<Result<WebSocketPort, TransportError>>): void;
}

function mockNet(): Net {
  const calls: { url: string; protocols: string[]; headers: Record<string, string> }[] = [];
  let handler: (call: number) => Promise<Result<WebSocketPort, TransportError>> = () => Promise.reject(new Error("brak reguły WebSocket"));
  return {
    calls,
    setWs(next) {
      handler = next;
    },
    port: {
      fetch: () => Promise.reject(new Error("niewspierane w teście WebSocket")),
      connectWebSocket: (url, protocols, headers) => {
        calls.push({ url, protocols: [...protocols], headers });
        return handler(calls.length - 1);
      },
    },
  };
}

function limits(partial: Partial<TransportLimits> = {}): TransportLimits {
  return { connectTimeoutMs: 1000, callTimeoutMs: 1000, maxOutputBytes: 0, ...partial };
}

function deps(net: Net, clock: Clock, lim: TransportLimits): TransportDeps {
  return { limits: lim, network: net.port, clock };
}

interface Recorder {
  handlers: TransportHandlers;
  messages: JsonRpcMessage[];
  closes: TransportClosed[];
}

function recorder(): Recorder {
  const messages: JsonRpcMessage[] = [];
  const closes: TransportClosed[] = [];
  return {
    messages,
    closes,
    handlers: { message: (m) => messages.push(m), closed: (e) => closes.push(e) },
  };
}

test("createWsTransport odrzuca adres o schemacie innym niż ws", () => {
  const net = mockNet();
  const fc = fakeClock();
  expect(createWsTransport({ kind: "ws", url: "http://127.0.0.1/mcp" }, deps(net, fc.clock, limits())).ok).toBe(false);
  expect(createWsTransport({ kind: "ws", url: "ws://127.0.0.1/mcp" }, deps(net, fc.clock, limits())).ok).toBe(true);
});

test("otwarcie łączy, ramkuje wysyłkę i dostarcza wiadomości z ramek", async () => {
  const net = mockNet();
  const fc = fakeClock();
  const socket = mockSocket();
  net.setWs(() => Promise.resolve(ok(socket.port)));
  const built = createWsTransport({ kind: "ws", url: "ws://127.0.0.1/mcp" }, deps(net, fc.clock, limits()));
  if (!built.ok) throw new Error("brak transportu");
  const rec = recorder();
  expect((await built.value.open(rec.handlers)).ok).toBe(true);
  expect(built.value.kind).toBe("ws");
  expect(net.calls[0]?.protocols).toEqual(["mcp"]);
  const sent = await built.value.send({ jsonrpc: "2.0", id: 1, method: "tools/list" });
  expect(sent.ok).toBe(true);
  expect(socket.sent.length).toBe(1);
  socket.emit("{\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{}}");
  expect(rec.messages.length).toBe(1);
  built.value.close();
});

test("send bez otwarcia i po zamknięciu zwraca błąd closed", async () => {
  const net = mockNet();
  const fc = fakeClock();
  const socket = mockSocket();
  net.setWs(() => Promise.resolve(ok(socket.port)));
  const built = createWsTransport({ kind: "ws", url: "ws://127.0.0.1/mcp" }, deps(net, fc.clock, limits()));
  if (!built.ok) throw new Error("brak transportu");
  const early = await built.value.send({ jsonrpc: "2.0", id: 1, method: "ping" });
  expect(early.ok).toBe(false);
  if (!early.ok) expect(early.error.code).toBe("closed");
  await built.value.open(recorder().handlers);
  built.value.close();
  const late = await built.value.send({ jsonrpc: "2.0", id: 2, method: "ping" });
  expect(late.ok).toBe(false);
  if (!late.ok) expect(late.error.code).toBe("closed");
});

test("przekroczenie limitu czasu połączenia zwraca błąd connect_timeout", async () => {
  const net = mockNet();
  const fc = fakeClock();
  net.setWs(() => new Promise(() => undefined));
  const built = createWsTransport({ kind: "ws", url: "ws://127.0.0.1/mcp" }, deps(net, fc.clock, limits({ connectTimeoutMs: 400 })));
  if (!built.ok) throw new Error("brak transportu");
  const opening = built.value.open(recorder().handlers);
  await tick();
  fc.advance(400);
  const result = await opening;
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error.code).toBe("connect_timeout");
});

test("błąd portu i odrzucenie obietnicy połączenia stają się błędem transportu", async () => {
  const fc = fakeClock();
  const netA = mockNet();
  netA.setWs(() => Promise.resolve(err<TransportError>({ code: "unauthorized", message: "brak" })));
  const a = createWsTransport({ kind: "ws", url: "ws://127.0.0.1/mcp" }, deps(netA, fc.clock, limits()));
  if (!a.ok) throw new Error("brak transportu");
  const ra = await a.value.open(recorder().handlers);
  expect(ra.ok).toBe(false);
  if (!ra.ok) expect(ra.error.code).toBe("unauthorized");

  const netB = mockNet();
  netB.setWs(() => Promise.reject(new Error("odmowa")));
  const b = createWsTransport({ kind: "ws", url: "ws://127.0.0.1/mcp" }, deps(netB, fc.clock, limits()));
  if (!b.ok) throw new Error("brak transportu");
  const rb = await b.value.open(recorder().handlers);
  expect(rb.ok).toBe(false);
  if (!rb.ok) expect(rb.error.code).toBe("network");
});

test("po zerwaniu gniazda transport łączy się ponownie i dostarcza nowe wiadomości", async () => {
  const net = mockNet();
  const fc = fakeClock();
  const first = mockSocket();
  const second = mockSocket();
  net.setWs((call) => Promise.resolve(ok(call === 0 ? first.port : second.port)));
  const built = createWsTransport({ kind: "ws", url: "ws://127.0.0.1/mcp" }, deps(net, fc.clock, limits()));
  if (!built.ok) throw new Error("brak transportu");
  const rec = recorder();
  await built.value.open(rec.handlers);
  first.drop("zerwane");
  await tick();
  fc.advance(600);
  await tick();
  second.emit("{\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{}}");
  expect(rec.messages.length).toBe(1);
  expect(net.calls.length).toBe(2);
  built.value.close();
});

test("zamknięcie anuluje zaplanowane ponowne połączenie i nie wykonuje kolejnych prób", async () => {
  const net = mockNet();
  const fc = fakeClock();
  const first = mockSocket();
  net.setWs(() => Promise.resolve(ok(first.port)));
  const built = createWsTransport({ kind: "ws", url: "ws://127.0.0.1/mcp" }, deps(net, fc.clock, limits()));
  if (!built.ok) throw new Error("brak transportu");
  const rec = recorder();
  await built.value.open(rec.handlers);
  first.drop("zerwane");
  expect(fc.pending()).toBe(1);
  built.value.close();
  expect(fc.pending()).toBe(0);
  fc.advance(60_000);
  await tick();
  expect(net.calls.length).toBe(1);
  expect(rec.closes.length).toBe(0);
  expect(built.value.closed).toBe(true);
});

test("wyczerpanie prób ponowienia zgłasza zerwanie przez handlers.closed", async () => {
  const net = mockNet();
  const fc = fakeClock();
  const first = mockSocket();
  net.setWs((call) => Promise.resolve(call === 0 ? ok(first.port) : err<TransportError>({ code: "network", message: "brak" })));
  const built = createWsTransport({ kind: "ws", url: "ws://127.0.0.1/mcp" }, deps(net, fc.clock, limits()));
  if (!built.ok) throw new Error("brak transportu");
  const rec = recorder();
  await built.value.open(rec.handlers);
  first.drop("zerwane");
  for (let i = 0; i < 6; i += 1) {
    await tick();
    fc.advance(10_000);
    await tick();
  }
  expect(rec.closes.length).toBeGreaterThanOrEqual(1);
  expect(built.value.closed).toBe(true);
});

test("ramka większa niż limit rozmiaru nie jest dostarczana", async () => {
  const net = mockNet();
  const fc = fakeClock();
  const socket = mockSocket();
  net.setWs(() => Promise.resolve(ok(socket.port)));
  const built = createWsTransport({ kind: "ws", url: "ws://127.0.0.1/mcp" }, deps(net, fc.clock, limits({ maxOutputBytes: 32 })));
  if (!built.ok) throw new Error("brak transportu");
  const rec = recorder();
  await built.value.open(rec.handlers);
  socket.emit(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { text: "z".repeat(200) } }));
  expect(rec.messages.length).toBe(0);
  expect(built.value.diagnostics()).toContain("odrzucono");
  built.value.close();
});

test("podtrzymanie łącza wysyła ping po okresie bezczynności", async () => {
  const net = mockNet();
  const fc = fakeClock();
  const socket = mockSocket();
  net.setWs(() => Promise.resolve(ok(socket.port)));
  const built = createWsTransport({ kind: "ws", url: "ws://127.0.0.1/mcp" }, deps(net, fc.clock, limits()));
  if (!built.ok) throw new Error("brak transportu");
  await built.value.open(recorder().handlers);
  fc.advance(30_000);
  const ping = socket.sent.find((frame) => frame.includes("\"ping\""));
  expect(ping).toBeDefined();
  built.value.close();
});

test("wyjątek przy wysyłce ramki zwraca błąd sieci", async () => {
  const net = mockNet();
  const fc = fakeClock();
  const socket = mockSocket(true);
  net.setWs(() => Promise.resolve(ok(socket.port)));
  const built = createWsTransport({ kind: "ws", url: "ws://127.0.0.1/mcp" }, deps(net, fc.clock, limits()));
  if (!built.ok) throw new Error("brak transportu");
  await built.value.open(recorder().handlers);
  const result = await built.value.send({ jsonrpc: "2.0", id: 1, method: "ping" });
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error.code).toBe("network");
  built.value.close();
});

test("zamknięcie zamyka gniazdo i nie zgłasza zerwania przez handlers.closed", async () => {
  const net = mockNet();
  const fc = fakeClock();
  const socket = mockSocket();
  net.setWs(() => Promise.resolve(ok(socket.port)));
  const built = createWsTransport({ kind: "ws", url: "ws://127.0.0.1/mcp" }, deps(net, fc.clock, limits()));
  if (!built.ok) throw new Error("brak transportu");
  const rec = recorder();
  await built.value.open(rec.handlers);
  built.value.close();
  expect(socket.closedWith()?.code).toBe(1000);
  expect(rec.closes.length).toBe(0);
  const parsed = JSON.parse(built.value.diagnostics()) as { kind: string; connected: boolean };
  expect(parsed.kind).toBe("ws");
  expect(parsed.connected).toBe(false);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
