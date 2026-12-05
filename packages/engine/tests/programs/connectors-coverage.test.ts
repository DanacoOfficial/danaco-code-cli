// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/programs/connectors-coverage.test.ts
// Responsibility:   Pokrycie ścieżek łączenia MCP: realny port sieciowy (fetch, strumień, WebSocket) oraz wybór fabryki transportu dla każdego rodzaju sieciowego z izolacją nieudanego połączenia.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { connectPrograms, nodeNetworkPort } from "@danaco-code-cli/engine/programs/connectors.ts";
import { createInProcessRegistry } from "@danaco-code-cli/engine/programs/transport-sdk.ts";
import { systemClock } from "@danaco-code-cli/shared/index.ts";
import { ToolRegistry } from "@danaco-code-cli/engine/tools/tool.ts";
import type { NetworkPort, TransportError } from "@danaco-code-cli/engine/programs/transport-types.ts";

// Port sieciowy, który zawsze zawodzi: pozwala wejść w każdą gałąź buildTransport bez prawdziwego serwera.
const failingNetwork: NetworkPort = {
  fetch: async () => {
    throw new Error("no network in this test");
  },
  connectWebSocket: async () => ({ ok: false, error: { code: "network", message: "no socket" } as TransportError }),
};

test("nodeNetworkPort runs a real HTTP fetch with header, text, a streamed body and a WebSocket round-trip", async () => {
  const server = Bun.serve({
    port: 0,
    fetch(request, self) {
      if (self.upgrade(request)) return undefined;
      return new Response("chunk-a\nchunk-b", { status: 201, headers: { "x-test": "yes" } });
    },
    websocket: {
      message(ws, message) {
        ws.send("echo:" + message);
      },
    },
  });
  const base = `http://127.0.0.1:${server.port}`;
  const net = nodeNetworkPort();
  try {
    const textResponse = await net.fetch(base + "/", { method: "GET", headers: {} });
    expect(textResponse.status).toBe(201);
    expect(textResponse.header("x-test")).toBe("yes");
    expect(textResponse.header("absent")).toBeUndefined();
    expect(await textResponse.text()).toContain("chunk-a");

    const streamResponse = await net.fetch(base + "/", { method: "POST", headers: { "x-req": "1" }, body: "ping" });
    const stream = streamResponse.stream();
    let streamed = "";
    if (stream) for await (const chunk of stream) streamed += chunk;
    expect(streamed).toContain("chunk-b");

    const connection = await net.connectWebSocket(`ws://127.0.0.1:${server.port}/`, [], {});
    expect(connection.ok).toBe(true);
    if (connection.ok) {
      const received = new Promise<string>((resolve) => connection.value.onMessage((message) => resolve(message)));
      const closed = new Promise<void>((resolve) => connection.value.onClose(() => resolve()));
      await new Promise((resolve) => setTimeout(resolve, 150));
      connection.value.send("hi");
      expect(await received).toBe("echo:hi");
      connection.value.close(1000, "done");
      await closed;
    }
  } finally {
    server.stop(true);
  }
});

test("nodeNetworkPort reports a WebSocket construction error as a transport error (coverage)", async () => {
  const net = nodeNetworkPort();
  const connection = await net.connectWebSocket("not-a-valid-ws-url", [], {});
  expect(connection.ok).toBe(false);
  if (!connection.ok) expect(connection.error.code).toBe("network");
});

test("buildTransport reaches every network factory and a failed connect is isolated per server (coverage)", async () => {
  const registry = new ToolRegistry();
  const inProcess = createInProcessRegistry();
  const connectors = await connectPrograms(
    registry,
    { DANACO_CODE_CLI_PROGRAMS_CALL_TIMEOUT_MS: "200", DANACO_CODE_CLI_PROGRAMS_CONNECT_TIMEOUT_MS: "200" },
    {
      pluginServers: {
        httpSrv: { type: "http", url: "http://127.0.0.1:9/mcp" },
        streamSrv: { type: "streamable-http", url: "http://127.0.0.1:9/mcp" },
        sseSrv: { type: "sse", url: "http://127.0.0.1:9/sse" },
        wsSrv: { type: "ws", url: "ws://127.0.0.1:9/ws" },
        sseIdeSrv: { type: "sse-ide", url: "http://127.0.0.1:9/sse" },
        wsIdeSrv: { type: "ws-ide", url: "ws://127.0.0.1:9/ws" },
        proxySrv: { type: "proxy", url: "http://127.0.0.1:9/proxy" },
      },
      inProcess,
      network: failingNetwork,
      clock: systemClock,
    },
  );
  try {
    expect(connectors.tools).toEqual([]);
    for (const name of ["httpSrv", "streamSrv", "sseSrv", "wsSrv", "sseIdeSrv", "wsIdeSrv", "proxySrv"]) {
      expect(Object.keys(connectors.failures)).toContain(name);
      expect(connectors.servers.find((server) => server.name === name)?.status).toBe("failed");
    }
  } finally {
    connectors.close();
  }
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
