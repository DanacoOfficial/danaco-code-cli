// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/programs/transport-http.test.ts
// Responsibility:   Testy transportu HTTP i streamable-http: nagłówki sesji i wersji protokołu, odpowiedzi JSON oraz text/event-stream, strumień wiadomości serwera po inicjalizacji, limity czasu i rozmiaru wyniku oraz przypadki błędne (kod HTTP mapowany na błąd, odpowiedź zbyt duża, limit czasu żądania).
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import type { Clock } from "@danaco-code-cli/shared/index.ts";
import { createHttpTransport } from "@danaco-code-cli/engine/programs/transport-http.ts";
import type {
  HttpRequestInit,
  HttpResponsePort,
  JsonRpcMessage,
  NetworkPort,
  TransportClosed,
  TransportDeps,
  TransportHandlers,
  TransportLimits,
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
  };
}

interface Channel {
  iterable: AsyncIterable<string>;
  push(chunk: string): void;
  end(): void;
}

function makeChannel(): Channel {
  const queue: string[] = [];
  let pending: ((result: IteratorResult<string>) => void) | undefined;
  let ended = false;
  return {
    iterable: {
      [Symbol.asyncIterator]() {
        return {
          next(): Promise<IteratorResult<string>> {
            const chunk = queue.shift();
            if (chunk !== undefined) return Promise.resolve({ value: chunk, done: false });
            if (ended) return Promise.resolve({ value: undefined, done: true });
            return new Promise((resolve) => {
              pending = resolve;
            });
          },
        };
      },
    },
    push(chunk: string) {
      if (pending !== undefined) {
        const resolve = pending;
        pending = undefined;
        resolve({ value: chunk, done: false });
      } else queue.push(chunk);
    },
    end() {
      ended = true;
      if (pending !== undefined) {
        const resolve = pending;
        pending = undefined;
        resolve({ value: undefined, done: true });
      }
    },
  };
}

function lower(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) out[key.toLowerCase()] = value;
  return out;
}

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): HttpResponsePort {
  const map = lower({ "content-type": "application/json", ...headers });
  return {
    status,
    header: (name) => map[name.toLowerCase()],
    text: () => Promise.resolve(typeof body === "string" ? body : JSON.stringify(body)),
    stream: () => undefined,
  };
}

function streamResponse(status: number, iterable: AsyncIterable<string>, headers: Record<string, string> = {}): HttpResponsePort {
  const map = lower({ "content-type": "text/event-stream", ...headers });
  return {
    status,
    header: (name) => map[name.toLowerCase()],
    text: () => Promise.resolve(""),
    stream: () => iterable,
  };
}

function plainResponse(status: number): HttpResponsePort {
  const map = lower({ "content-type": "text/plain" });
  return { status, header: (name) => map[name.toLowerCase()], text: () => Promise.resolve("ok"), stream: () => undefined };
}

interface Net {
  port: NetworkPort;
  calls: { url: string; init: HttpRequestInit }[];
  setFetch(handler: (url: string, init: HttpRequestInit) => Promise<HttpResponsePort>): void;
}

function mockNet(): Net {
  const calls: { url: string; init: HttpRequestInit }[] = [];
  let handler: (url: string, init: HttpRequestInit) => Promise<HttpResponsePort> = () => Promise.reject(new Error("brak reguły fetch"));
  return {
    calls,
    setFetch(next) {
      handler = next;
    },
    port: {
      fetch: (url, init) => {
        calls.push({ url, init });
        return handler(url, init);
      },
      connectWebSocket: () => Promise.reject(new Error("niewspierane w teście HTTP")),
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

const INIT: JsonRpcMessage = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } };

test("createHttpTransport buduje warianty http i streamable-http, odrzuca zły adres", () => {
  const net = mockNet();
  const fc = fakeClock();
  const http = createHttpTransport({ kind: "http", url: "http://127.0.0.1/mcp" }, deps(net, fc.clock, limits()));
  expect(http.ok).toBe(true);
  if (http.ok) expect(http.value.kind).toBe("http");
  const streamable = createHttpTransport({ kind: "streamable-http", url: "https://host/mcp" }, deps(net, fc.clock, limits()));
  expect(streamable.ok).toBe(true);
  if (streamable.ok) expect(streamable.value.kind).toBe("streamable-http");
  const bad = createHttpTransport({ kind: "http", url: "ws://127.0.0.1/mcp" }, deps(net, fc.clock, limits()));
  expect(bad.ok).toBe(false);
});

test("drugie otwarcie i otwarcie po zamknięciu zwracają błąd", async () => {
  const net = mockNet();
  const fc = fakeClock();
  const built = createHttpTransport({ kind: "http", url: "http://127.0.0.1/mcp" }, deps(net, fc.clock, limits()));
  if (!built.ok) throw new Error("brak transportu");
  const rec = recorder();
  expect((await built.value.open(rec.handlers)).ok).toBe(true);
  expect((await built.value.open(rec.handlers)).ok).toBe(false);
  built.value.close();
  const another = createHttpTransport({ kind: "http", url: "http://127.0.0.1/mcp" }, deps(net, fc.clock, limits()));
  if (!another.ok) throw new Error("brak transportu");
  another.value.close();
  expect((await another.value.open(rec.handlers)).ok).toBe(false);
});

test("inicjalizacja przejmuje identyfikator sesji i dokłada nagłówki do kolejnych żądań", async () => {
  const net = mockNet();
  const fc = fakeClock();
  const listen = makeChannel();
  net.setFetch((_, init) => {
    if (init.method === "GET") return Promise.resolve(streamResponse(200, listen.iterable));
    if ("body" in init && typeof init.body === "string" && init.body.includes("initialize")) {
      return Promise.resolve(jsonResponse(200, { jsonrpc: "2.0", id: 1, result: {} }, { "mcp-session-id": "S-9" }));
    }
    return Promise.resolve(jsonResponse(200, { jsonrpc: "2.0", id: 2, result: {} }));
  });
  const built = createHttpTransport({ kind: "streamable-http", url: "http://127.0.0.1/mcp" }, deps(net, fc.clock, limits()));
  if (!built.ok) throw new Error("brak transportu");
  const rec = recorder();
  await built.value.open(rec.handlers);
  const initResult = await built.value.send(INIT);
  expect(initResult.ok).toBe(true);
  expect(rec.messages.length).toBe(1);
  await tick();
  const second = await built.value.send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  expect(second.ok).toBe(true);
  const posts = net.calls.filter((c) => c.init.method === "POST");
  const last = posts[posts.length - 1];
  expect(last?.init.headers["Mcp-Session-Id"]).toBe("S-9");
  expect(last?.init.headers["MCP-Protocol-Version"]).toBe("2025-06-18");
  const init = posts[0];
  expect(init?.init.headers["Mcp-Session-Id"]).toBeUndefined();
  built.value.close();
});

test("kod HTTP spoza zakresu sukcesu jest mapowany na błąd transportu", async () => {
  const net = mockNet();
  const fc = fakeClock();
  net.setFetch(() => Promise.resolve(jsonResponse(401, { error: "brak" })));
  const built = createHttpTransport({ kind: "http", url: "http://127.0.0.1/mcp" }, deps(net, fc.clock, limits()));
  if (!built.ok) throw new Error("brak transportu");
  await built.value.open(recorder().handlers);
  const result = await built.value.send({ jsonrpc: "2.0", id: 1, method: "tools/list" });
  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.error.code).toBe("unauthorized");
    expect(result.error.httpStatus).toBe(401);
  }
});

test("odpowiedź 202 jest potwierdzeniem bez dostarczenia wiadomości", async () => {
  const net = mockNet();
  const fc = fakeClock();
  net.setFetch(() => Promise.resolve(plainResponseWithStatus(202)));
  const built = createHttpTransport({ kind: "http", url: "http://127.0.0.1/mcp" }, deps(net, fc.clock, limits()));
  if (!built.ok) throw new Error("brak transportu");
  const rec = recorder();
  await built.value.open(rec.handlers);
  const result = await built.value.send({ jsonrpc: "2.0", method: "notifications/initialized" });
  expect(result.ok).toBe(true);
  expect(rec.messages.length).toBe(0);
});

function plainResponseWithStatus(status: number): HttpResponsePort {
  return { status, header: () => undefined, text: () => Promise.resolve(""), stream: () => undefined };
}

test("odpowiedź application/json dostarcza wsad wiadomości", async () => {
  const net = mockNet();
  const fc = fakeClock();
  net.setFetch(() => Promise.resolve(jsonResponse(200, [
    { jsonrpc: "2.0", id: 1, result: {} },
    { jsonrpc: "2.0", method: "notifications/message", params: {} },
  ])));
  const built = createHttpTransport({ kind: "http", url: "http://127.0.0.1/mcp" }, deps(net, fc.clock, limits()));
  if (!built.ok) throw new Error("brak transportu");
  const rec = recorder();
  await built.value.open(rec.handlers);
  await built.value.send({ jsonrpc: "2.0", id: 1, method: "tools/list" });
  expect(rec.messages.length).toBe(2);
});

test("odpowiedź text/event-stream dostarcza wiadomości ze strumienia", async () => {
  const net = mockNet();
  const fc = fakeClock();
  const channel = makeChannel();
  channel.push("id: 11\nevent: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{}}\n\n");
  channel.end();
  net.setFetch(() => Promise.resolve(streamResponse(200, channel.iterable)));
  const built = createHttpTransport({ kind: "streamable-http", url: "http://127.0.0.1/mcp" }, deps(net, fc.clock, limits()));
  if (!built.ok) throw new Error("brak transportu");
  const rec = recorder();
  await built.value.open(rec.handlers);
  const result = await built.value.send({ jsonrpc: "2.0", id: 1, method: "tools/list" });
  expect(result.ok).toBe(true);
  expect(rec.messages.length).toBe(1);
  expect(built.value.diagnostics()).toContain("11");
});

test("odpowiedź JSON większa niż limit kończy się błędem too_large", async () => {
  const net = mockNet();
  const fc = fakeClock();
  net.setFetch(() => Promise.resolve(jsonResponse(200, { jsonrpc: "2.0", id: 1, result: { text: "x".repeat(500) } })));
  const built = createHttpTransport({ kind: "http", url: "http://127.0.0.1/mcp" }, deps(net, fc.clock, limits({ maxOutputBytes: 64 })));
  if (!built.ok) throw new Error("brak transportu");
  const rec = recorder();
  await built.value.open(rec.handlers);
  const result = await built.value.send({ jsonrpc: "2.0", id: 1, method: "tools/call" });
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error.code).toBe("too_large");
  expect(rec.messages.length).toBe(0);
});

test("strumień zdarzeń większy niż limit kończy się błędem too_large", async () => {
  const net = mockNet();
  const fc = fakeClock();
  const channel = makeChannel();
  channel.push("data: " + "y".repeat(500) + "\n\n");
  channel.end();
  net.setFetch(() => Promise.resolve(streamResponse(200, channel.iterable)));
  const built = createHttpTransport({ kind: "streamable-http", url: "http://127.0.0.1/mcp" }, deps(net, fc.clock, limits({ maxOutputBytes: 64 })));
  if (!built.ok) throw new Error("brak transportu");
  await built.value.open(recorder().handlers);
  const result = await built.value.send({ jsonrpc: "2.0", id: 1, method: "tools/call" });
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error.code).toBe("too_large");
});

test("przekroczenie limitu czasu żądania zwraca błąd call_timeout", async () => {
  const net = mockNet();
  const fc = fakeClock();
  net.setFetch((_, init) => new Promise<HttpResponsePort>((_resolve, reject) => {
    init.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
  }));
  const built = createHttpTransport({ kind: "http", url: "http://127.0.0.1/mcp" }, deps(net, fc.clock, limits({ callTimeoutMs: 250 })));
  if (!built.ok) throw new Error("brak transportu");
  await built.value.open(recorder().handlers);
  const pending = built.value.send({ jsonrpc: "2.0", id: 1, method: "tools/list" });
  await tick();
  fc.advance(250);
  const result = await pending;
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error.code).toBe("call_timeout");
});

test("po inicjalizacji otwiera strumień serwera i dostarcza powiadomienie spoza żądania", async () => {
  const net = mockNet();
  const fc = fakeClock();
  const listen = makeChannel();
  net.setFetch((_, init) => {
    if (init.method === "GET") return Promise.resolve(streamResponse(200, listen.iterable));
    return Promise.resolve(jsonResponse(200, { jsonrpc: "2.0", id: 1, result: {} }, { "mcp-session-id": "S1" }));
  });
  const built = createHttpTransport({ kind: "streamable-http", url: "http://127.0.0.1/mcp" }, deps(net, fc.clock, limits()));
  if (!built.ok) throw new Error("brak transportu");
  const rec = recorder();
  await built.value.open(rec.handlers);
  await built.value.send(INIT);
  await tick();
  const getCall = net.calls.find((c) => c.init.method === "GET");
  expect(getCall?.init.headers["Mcp-Session-Id"]).toBe("S1");
  listen.push("event: message\ndata: {\"jsonrpc\":\"2.0\",\"method\":\"notifications/tools/list_changed\"}\n\n");
  await tick();
  const changed = rec.messages.some((m) => "method" in m && m.method === "notifications/tools/list_changed");
  expect(changed).toBe(true);
  built.value.close();
});

test("strumień serwera z kodem 405 jest wyłączany bez błędu kanału żądań", async () => {
  const net = mockNet();
  const fc = fakeClock();
  net.setFetch((_, init) => {
    if (init.method === "GET") return Promise.resolve(plainResponseWithStatus(405));
    return Promise.resolve(jsonResponse(200, { jsonrpc: "2.0", id: 1, result: {} }));
  });
  const built = createHttpTransport({ kind: "streamable-http", url: "http://127.0.0.1/mcp" }, deps(net, fc.clock, limits()));
  if (!built.ok) throw new Error("brak transportu");
  await built.value.open(recorder().handlers);
  await built.value.send(INIT);
  await tick();
  const parsed = JSON.parse(built.value.diagnostics()) as { listening: boolean };
  expect(parsed.listening).toBe(false);
  built.value.close();
});

test("odpowiedź 2xx o nieznanym typie zawartości nie dostarcza wiadomości", async () => {
  const net = mockNet();
  const fc = fakeClock();
  net.setFetch(() => Promise.resolve(plainResponse(200)));
  const built = createHttpTransport({ kind: "http", url: "http://127.0.0.1/mcp" }, deps(net, fc.clock, limits()));
  if (!built.ok) throw new Error("brak transportu");
  const rec = recorder();
  await built.value.open(rec.handlers);
  const result = await built.value.send({ jsonrpc: "2.0", id: 1, method: "tools/list" });
  expect(result.ok).toBe(true);
  expect(rec.messages.length).toBe(0);
});

test("send po zamknięciu zwraca błąd closed", async () => {
  const net = mockNet();
  const fc = fakeClock();
  net.setFetch(() => Promise.resolve(jsonResponse(200, {})));
  const built = createHttpTransport({ kind: "http", url: "http://127.0.0.1/mcp" }, deps(net, fc.clock, limits()));
  if (!built.ok) throw new Error("brak transportu");
  built.value.close();
  const result = await built.value.send({ jsonrpc: "2.0", id: 1, method: "tools/list" });
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error.code).toBe("closed");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
