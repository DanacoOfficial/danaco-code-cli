// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/programs/transport-sse.test.ts
// Responsibility:   Testy transportu SSE i wspólnych funkcji sieciowych: parser SSE, ustalanie kanału żądań, wysyłka POST, limity czasu i rozmiaru, ponowne łączenie z identyfikatorem ostatniego zdarzenia oraz przypadki wrogie (złe źródło kanału żądań, zbyt duże wiadomości, zerwania).
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import type { Clock } from "@danaco-code-cli/shared/index.ts";
import {
  createSseParser,
  createSseTransport,
  httpErrorCode,
  isLoopbackHost,
  parseJsonRpcBatch,
  parseUrl,
} from "@danaco-code-cli/engine/programs/transport-sse.ts";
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

const HTTP_SCHEMES: readonly string[] = ["http:", "https:"];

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
  fail(error: unknown): void;
}

function makeChannel(): Channel {
  const queue: string[] = [];
  let pending: ((result: IteratorResult<string>) => void) | undefined;
  let rejectPending: ((error: unknown) => void) | undefined;
  let ended = false;
  let failure: unknown;
  return {
    iterable: {
      [Symbol.asyncIterator]() {
        return {
          next(): Promise<IteratorResult<string>> {
            const chunk = queue.shift();
            if (chunk !== undefined) return Promise.resolve({ value: chunk, done: false });
            if (failure !== undefined) return Promise.reject(failure);
            if (ended) return Promise.resolve({ value: undefined, done: true });
            return new Promise((resolve, reject) => {
              pending = resolve;
              rejectPending = reject;
            });
          },
        };
      },
    },
    push(chunk: string) {
      if (pending !== undefined) {
        const resolve = pending;
        pending = undefined;
        rejectPending = undefined;
        resolve({ value: chunk, done: false });
      } else queue.push(chunk);
    },
    end() {
      ended = true;
      if (pending !== undefined) {
        const resolve = pending;
        pending = undefined;
        rejectPending = undefined;
        resolve({ value: undefined, done: true });
      }
    },
    fail(error: unknown) {
      failure = error;
      if (rejectPending !== undefined) {
        const reject = rejectPending;
        pending = undefined;
        rejectPending = undefined;
        reject(error);
      }
    },
  };
}

function lower(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) out[key.toLowerCase()] = value;
  return out;
}

function sseResponse(status: number, iterable: AsyncIterable<string> | undefined, headers: Record<string, string> = {}): HttpResponsePort {
  const map = lower({ "content-type": "text/event-stream", ...headers });
  return {
    status,
    header: (name) => map[name.toLowerCase()],
    text: () => Promise.resolve(""),
    stream: () => iterable,
  };
}

function okResponse(status: number): HttpResponsePort {
  return { status, header: () => undefined, text: () => Promise.resolve(""), stream: () => undefined };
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
      connectWebSocket: () => Promise.reject(new Error("niewspierane w teście SSE")),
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
    handlers: {
      message: (m) => messages.push(m),
      closed: (e) => closes.push(e),
    },
  };
}

function wireAbort(init: HttpRequestInit, channel: Channel): void {
  init.signal?.addEventListener("abort", () => channel.fail(new Error("aborted")), { once: true });
}

test("parser SSE składa zdarzenia z pól data, event i id oraz pomija komentarze", () => {
  const parser = createSseParser();
  const events = parser.push(": komentarz\r\nevent: endpoint\r\ndata: /messages?id=1\r\n\r\nid: 7\ndata: line1\ndata: line2\n\n");
  expect(events.length).toBe(2);
  expect(events[0]).toEqual({ event: "endpoint", data: "/messages?id=1", id: undefined });
  expect(events[1]).toEqual({ event: "message", data: "line1\nline2", id: "7" });
});

test("parser SSE skleja zdarzenie przychodzące w wielu fragmentach", () => {
  const parser = createSseParser();
  expect(parser.push("data: pa")).toEqual([]);
  const events = parser.push("rt\n\n");
  expect(events).toEqual([{ event: "message", data: "part", id: undefined }]);
});

test("parseUrl odrzuca niepoprawny adres i zły schemat", () => {
  expect(parseUrl("http://127.0.0.1:1/x", HTTP_SCHEMES).ok).toBe(true);
  expect(parseUrl("::::", HTTP_SCHEMES).ok).toBe(false);
  const scheme = parseUrl("ftp://host/x", HTTP_SCHEMES);
  expect(scheme.ok).toBe(false);
});

test("isLoopbackHost rozpoznaje host pętli zwrotnej", () => {
  expect(isLoopbackHost(new URL("http://127.0.0.1:9/x"))).toBe(true);
  expect(isLoopbackHost(new URL("http://localhost/x"))).toBe(true);
  expect(isLoopbackHost(new URL("http://[::1]/x"))).toBe(true);
  expect(isLoopbackHost(new URL("http://app.localhost/x"))).toBe(true);
  expect(isLoopbackHost(new URL("http://example.com/x"))).toBe(false);
});

test("httpErrorCode mapuje kody HTTP na kody błędu transportu", () => {
  expect(httpErrorCode(401)).toBe("unauthorized");
  expect(httpErrorCode(403)).toBe("unauthorized");
  expect(httpErrorCode(500)).toBe("network");
  expect(httpErrorCode(404)).toBe("protocol");
});

test("parseJsonRpcBatch obsługuje obiekt, wsad i wejście niepoprawne", () => {
  expect(parseJsonRpcBatch("{\"jsonrpc\":\"2.0\",\"method\":\"x\"}").length).toBe(1);
  expect(parseJsonRpcBatch("[{\"a\":1},{\"b\":2},5]").length).toBe(2);
  expect(parseJsonRpcBatch("nie-json")).toEqual([]);
});

test("createSseTransport odrzuca adres o złym schemacie", () => {
  const net = mockNet();
  const fc = fakeClock();
  const built = createSseTransport({ kind: "sse", url: "ws://127.0.0.1/x" }, deps(net, fc.clock, limits()));
  expect(built.ok).toBe(false);
  if (!built.ok) expect(built.error.code).toBe("config");
});

test("otwarcie odbiera kanał żądań i dostarcza wiadomości serwera", async () => {
  const net = mockNet();
  const fc = fakeClock();
  const channel = makeChannel();
  net.setFetch((_, init) => {
    wireAbort(init, channel);
    return Promise.resolve(sseResponse(200, channel.iterable));
  });
  const built = createSseTransport({ kind: "sse", url: "http://127.0.0.1:7000/sse" }, deps(net, fc.clock, limits()));
  expect(built.ok).toBe(true);
  if (!built.ok) return;
  const rec = recorder();
  const opening = built.value.open(rec.handlers);
  await tick();
  channel.push("event: endpoint\ndata: /messages?s=1\n\n");
  const result = await opening;
  expect(result.ok).toBe(true);
  expect(built.value.kind).toBe("sse");
  channel.push("event: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{}}\n\n");
  await tick();
  expect(rec.messages.length).toBe(1);
  built.value.close();
});

test("send wysyła POST pod kanał żądań i mapuje kod HTTP na błąd", async () => {
  const net = mockNet();
  const fc = fakeClock();
  const channel = makeChannel();
  let postStatus = 202;
  net.setFetch((_, init) => {
    if (init.method === "GET") {
      wireAbort(init, channel);
      return Promise.resolve(sseResponse(200, channel.iterable));
    }
    return Promise.resolve(okResponse(postStatus));
  });
  const built = createSseTransport({ kind: "sse", url: "http://127.0.0.1:7000/sse" }, deps(net, fc.clock, limits()));
  if (!built.ok) throw new Error("spodziewano się transportu");
  const rec = recorder();
  const opening = built.value.open(rec.handlers);
  await tick();
  channel.push("event: endpoint\ndata: http://127.0.0.1:7000/messages\n\n");
  await opening;
  const first = await built.value.send({ jsonrpc: "2.0", id: 1, method: "ping" });
  expect(first.ok).toBe(true);
  const post = net.calls.find((c) => c.init.method === "POST");
  expect(post?.url).toBe("http://127.0.0.1:7000/messages");
  postStatus = 500;
  const second = await built.value.send({ jsonrpc: "2.0", id: 2, method: "ping" });
  expect(second.ok).toBe(false);
  if (!second.ok) expect(second.error.code).toBe("network");
  built.value.close();
});

test("send przed ustaleniem kanału i po zamknięciu zwraca błąd", async () => {
  const net = mockNet();
  const fc = fakeClock();
  net.setFetch(() => Promise.resolve(okResponse(200)));
  const built = createSseTransport({ kind: "sse", url: "http://127.0.0.1/sse" }, deps(net, fc.clock, limits()));
  if (!built.ok) throw new Error("spodziewano się transportu");
  const early = await built.value.send({ jsonrpc: "2.0", id: 1, method: "ping" });
  expect(early.ok).toBe(false);
  if (!early.ok) expect(early.error.code).toBe("protocol");
  built.value.close();
  const afterClose = await built.value.send({ jsonrpc: "2.0", id: 2, method: "ping" });
  expect(afterClose.ok).toBe(false);
  if (!afterClose.ok) expect(afterClose.error.code).toBe("closed");
});

test("kanał żądań o innym źródle zamyka transport z błędem protokołu", async () => {
  const net = mockNet();
  const fc = fakeClock();
  const channel = makeChannel();
  net.setFetch((_, init) => {
    wireAbort(init, channel);
    return Promise.resolve(sseResponse(200, channel.iterable));
  });
  const built = createSseTransport({ kind: "sse", url: "http://127.0.0.1:7000/sse" }, deps(net, fc.clock, limits()));
  if (!built.ok) throw new Error("spodziewano się transportu");
  const rec = recorder();
  const opening = built.value.open(rec.handlers);
  await tick();
  channel.push("event: endpoint\ndata: http://evil.example.com/messages\n\n");
  const result = await opening;
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error.code).toBe("protocol");
  expect(built.value.closed).toBe(true);
});

test("odpowiedź GET inna niż 200 oraz brak strumienia kończą otwarcie błędem", async () => {
  const fc = fakeClock();
  const netA = mockNet();
  netA.setFetch(() => Promise.resolve(sseResponse(503, undefined)));
  const a = createSseTransport({ kind: "sse", url: "http://127.0.0.1/sse" }, deps(netA, fc.clock, limits()));
  if (!a.ok) throw new Error("brak transportu");
  const ra = await a.value.open(recorder().handlers);
  expect(ra.ok).toBe(false);
  if (!ra.ok) expect(ra.error.code).toBe("network");

  const netB = mockNet();
  netB.setFetch(() => Promise.resolve(sseResponse(200, undefined)));
  const b = createSseTransport({ kind: "sse", url: "http://127.0.0.1/sse" }, deps(netB, fc.clock, limits()));
  if (!b.ok) throw new Error("brak transportu");
  const rb = await b.value.open(recorder().handlers);
  expect(rb.ok).toBe(false);
  if (!rb.ok) expect(rb.error.code).toBe("protocol");
});

test("brak zdarzenia kanału w limicie czasu kończy otwarcie błędem limitu połączenia", async () => {
  const net = mockNet();
  const fc = fakeClock();
  const channel = makeChannel();
  net.setFetch((_, init) => {
    wireAbort(init, channel);
    return Promise.resolve(sseResponse(200, channel.iterable));
  });
  const built = createSseTransport({ kind: "sse", url: "http://127.0.0.1/sse" }, deps(net, fc.clock, limits({ connectTimeoutMs: 300 })));
  if (!built.ok) throw new Error("brak transportu");
  const opening = built.value.open(recorder().handlers);
  await tick();
  fc.advance(300);
  const result = await opening;
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error.code).toBe("connect_timeout");
});

test("po zerwaniu transport łączy się ponownie z nagłówkiem Last-Event-ID", async () => {
  const net = mockNet();
  const fc = fakeClock();
  let channel = makeChannel();
  net.setFetch((_, init) => {
    wireAbort(init, channel);
    return Promise.resolve(sseResponse(200, channel.iterable));
  });
  const built = createSseTransport({ kind: "sse", url: "http://127.0.0.1:7000/sse" }, deps(net, fc.clock, limits()));
  if (!built.ok) throw new Error("brak transportu");
  const rec = recorder();
  const opening = built.value.open(rec.handlers);
  await tick();
  channel.push("id: 42\nevent: endpoint\ndata: http://127.0.0.1:7000/messages\n\n");
  await opening;
  const nextChannel = makeChannel();
  channel.fail(new Error("zerwane"));
  channel = nextChannel;
  await tick();
  fc.advance(600);
  await tick();
  nextChannel.push("event: endpoint\ndata: http://127.0.0.1:7000/messages\n\n");
  await tick();
  const getCalls = net.calls.filter((c) => c.init.method === "GET");
  expect(getCalls.length).toBeGreaterThanOrEqual(2);
  const resumed = getCalls[getCalls.length - 1];
  expect(resumed?.init.headers["Last-Event-ID"]).toBe("42");
  built.value.close();
});

test("wyczerpanie prób ponowienia zgłasza zerwanie przez handlers.closed", async () => {
  const net = mockNet();
  const fc = fakeClock();
  const first = makeChannel();
  let current = first;
  net.setFetch((_, init) => {
    wireAbort(init, current);
    return Promise.resolve(sseResponse(200, current.iterable));
  });
  const built = createSseTransport({ kind: "sse", url: "http://127.0.0.1/sse" }, deps(net, fc.clock, limits()));
  if (!built.ok) throw new Error("brak transportu");
  const rec = recorder();
  const opening = built.value.open(rec.handlers);
  await tick();
  first.push("event: endpoint\ndata: http://127.0.0.1/messages\n\n");
  await opening;
  current.fail(new Error("zerwane"));
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const next = makeChannel();
    current = next;
    await tick();
    fc.advance(20_000);
    await tick();
    next.fail(new Error("zerwane"));
    await tick();
  }
  expect(rec.closes.length).toBeGreaterThanOrEqual(1);
  expect(built.value.closed).toBe(true);
});

test("wiadomość większa niż limit rozmiaru nie jest dostarczana", async () => {
  const net = mockNet();
  const fc = fakeClock();
  const channel = makeChannel();
  net.setFetch((_, init) => {
    wireAbort(init, channel);
    return Promise.resolve(sseResponse(200, channel.iterable));
  });
  const built = createSseTransport({ kind: "sse", url: "http://127.0.0.1/sse" }, deps(net, fc.clock, limits({ maxOutputBytes: 32 })));
  if (!built.ok) throw new Error("brak transportu");
  const rec = recorder();
  const opening = built.value.open(rec.handlers);
  await tick();
  channel.push("event: endpoint\ndata: http://127.0.0.1/messages\n\n");
  await opening;
  const big = JSON.stringify({ jsonrpc: "2.0", id: 1, result: { text: "x".repeat(200) } });
  channel.push(`event: message\ndata: ${big}\n\n`);
  await tick();
  expect(rec.messages.length).toBe(0);
  const diag = built.value.diagnostics();
  expect(diag).toContain("odrzucono");
  built.value.close();
});

test("diagnostics zwraca stan transportu w formacie JSON", async () => {
  const net = mockNet();
  const fc = fakeClock();
  net.setFetch(() => Promise.resolve(okResponse(200)));
  const built = createSseTransport({ kind: "sse", url: "http://127.0.0.1/sse" }, deps(net, fc.clock, limits()));
  if (!built.ok) throw new Error("brak transportu");
  const parsed = JSON.parse(built.value.diagnostics()) as { kind: string; closed: boolean };
  expect(parsed.kind).toBe("sse");
  expect(parsed.closed).toBe(false);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
