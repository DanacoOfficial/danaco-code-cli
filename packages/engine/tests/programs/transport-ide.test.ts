// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/programs/transport-ide.test.ts
// Responsibility:   Testy transportu integracji z IDE: budowa wariantów sse-ide i ws-ide, wymuszenie hosta pętli zwrotnej, odrzucenie złego schematu oraz nieobsługiwanego wariantu, a także działanie zbudowanego transportu (dostarczenie wiadomości po SSE i po WebSocket w trybie IDE).
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { ok } from "@danaco-code-cli/shared/index.ts";
import type { Clock, Result } from "@danaco-code-cli/shared/index.ts";
import { createIdeTransport } from "@danaco-code-cli/engine/programs/transport-ide.ts";
import type {
  HttpRequestInit,
  HttpResponsePort,
  JsonRpcMessage,
  NetworkPort,
  NetworkTransportSpec,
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

const clock: Clock = {
  now: () => 0,
  monotonicNow: () => 0,
  setTimeout: (_cb, _ms) => () => undefined,
};

interface Channel {
  iterable: AsyncIterable<string>;
  push(chunk: string): void;
}

function makeChannel(): Channel {
  const queue: string[] = [];
  let pending: ((result: IteratorResult<string>) => void) | undefined;
  return {
    iterable: {
      [Symbol.asyncIterator]() {
        return {
          next(): Promise<IteratorResult<string>> {
            const chunk = queue.shift();
            if (chunk !== undefined) return Promise.resolve({ value: chunk, done: false });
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
  };
}

function sseResponse(iterable: AsyncIterable<string>): HttpResponsePort {
  return {
    status: 200,
    header: (name) => (name.toLowerCase() === "content-type" ? "text/event-stream" : undefined),
    text: () => Promise.resolve(""),
    stream: () => iterable,
  };
}

interface MockSocket {
  port: WebSocketPort;
  emit(data: string): void;
}

function mockSocket(): MockSocket {
  let onMessage: ((data: string) => void) | undefined;
  return {
    port: {
      send: () => undefined,
      close: () => undefined,
      onMessage: (handler) => {
        onMessage = handler;
      },
      onClose: () => undefined,
    },
    emit: (data) => onMessage?.(data),
  };
}

function netWith(fetchHandler?: (url: string, init: HttpRequestInit) => Promise<HttpResponsePort>, socket?: WebSocketPort): NetworkPort {
  return {
    fetch: fetchHandler ?? (() => Promise.reject(new Error("brak reguły fetch"))),
    connectWebSocket: socket !== undefined
      ? () => Promise.resolve(ok<WebSocketPort>(socket) as Result<WebSocketPort, TransportError>)
      : () => Promise.reject(new Error("brak reguły WebSocket")),
  };
}

function deps(network: NetworkPort): TransportDeps {
  const limits: TransportLimits = { connectTimeoutMs: 1000, callTimeoutMs: 1000, maxOutputBytes: 0 };
  return { limits, network, clock };
}

function recorder(): { handlers: TransportHandlers; messages: JsonRpcMessage[]; closes: TransportClosed[] } {
  const messages: JsonRpcMessage[] = [];
  const closes: TransportClosed[] = [];
  return { messages, closes, handlers: { message: (m) => messages.push(m), closed: (e) => closes.push(e) } };
}

test("sse-ide na hoście pętli zwrotnej buduje się, otwiera i dostarcza wiadomości", async () => {
  const channel = makeChannel();
  const network = netWith(() => Promise.resolve(sseResponse(channel.iterable)));
  const spec: NetworkTransportSpec = { kind: "sse-ide", url: "http://127.0.0.1:7123/sse" };
  const built = createIdeTransport(spec, deps(network));
  expect(built.ok).toBe(true);
  if (!built.ok) return;
  expect(built.value.kind).toBe("sse-ide");
  const rec = recorder();
  const opening = built.value.open(rec.handlers);
  await tick();
  channel.push("event: endpoint\ndata: http://127.0.0.1:7123/messages\n\n");
  expect((await opening).ok).toBe(true);
  channel.push("event: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{}}\n\n");
  await tick();
  expect(rec.messages.length).toBe(1);
  built.value.close();
});

test("sse-ide poza hostem pętli zwrotnej jest odrzucany", () => {
  const network = netWith(() => Promise.reject(new Error("nie wywołane")));
  const spec: NetworkTransportSpec = { kind: "sse-ide", url: "http://example.com/sse" };
  const built = createIdeTransport(spec, deps(network));
  expect(built.ok).toBe(false);
  if (!built.ok) expect(built.error.code).toBe("config");
});

test("ws-ide na hoście pętli zwrotnej buduje się, łączy i dostarcza ramki", async () => {
  const socket = mockSocket();
  const network = netWith(undefined, socket.port);
  const spec: NetworkTransportSpec = { kind: "ws-ide", url: "ws://127.0.0.1:7123/mcp" };
  const built = createIdeTransport(spec, deps(network));
  expect(built.ok).toBe(true);
  if (!built.ok) return;
  expect(built.value.kind).toBe("ws-ide");
  const rec = recorder();
  await built.value.open(rec.handlers);
  socket.emit("{\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{}}");
  expect(rec.messages.length).toBe(1);
  built.value.close();
});

test("ws-ide poza hostem pętli zwrotnej jest odrzucany", () => {
  const network = netWith(undefined, mockSocket().port);
  const spec: NetworkTransportSpec = { kind: "ws-ide", url: "ws://10.0.0.5/mcp" };
  const built = createIdeTransport(spec, deps(network));
  expect(built.ok).toBe(false);
  if (!built.ok) expect(built.error.code).toBe("config");
});

test("nieobsługiwany wariant transportu IDE jest odrzucany", () => {
  const network = netWith();
  const spec = { kind: "http", url: "http://127.0.0.1/x" } as unknown as NetworkTransportSpec;
  const built = createIdeTransport(spec, deps(network));
  expect(built.ok).toBe(false);
  if (!built.ok) expect(built.error.code).toBe("config");
});

test("sse-ide ze złym schematem adresu jest odrzucany", () => {
  const built = createIdeTransport({ kind: "sse-ide", url: "ws://127.0.0.1/sse" }, deps(netWith()));
  expect(built.ok).toBe(false);
  if (!built.ok) expect(built.error.code).toBe("config");
});

test("ws-ide ze złym schematem adresu jest odrzucany", () => {
  const built = createIdeTransport({ kind: "ws-ide", url: "http://127.0.0.1/mcp" }, deps(netWith()));
  expect(built.ok).toBe(false);
  if (!built.ok) expect(built.error.code).toBe("config");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
