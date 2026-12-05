// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/programs/connectors-network.test.ts
// Responsibility:   Testy łączenia z serwerami MCP przez transport SDK: rejestracja narzędzi i zasobów, izolacja nieudanych połączeń, zgoda użytkownika na elicitation i sampling oraz odporność na uszkodzony plik konfiguracji.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { connectPrograms } from "@danaco-code-cli/engine/programs/connectors.ts";
import { createInProcessRegistry, createInProcessServer } from "@danaco-code-cli/engine/programs/transport-sdk.ts";
import { systemClock } from "@danaco-code-cli/shared/index.ts";
import { ToolRegistry } from "@danaco-code-cli/engine/tools/tool.ts";
import type { JsonRpcMessage, NetworkPort, TransportError } from "@danaco-code-cli/engine/programs/transport-types.ts";

let workspace = "";

const network: NetworkPort = {
  fetch: async () => {
    throw new Error("network is not used by the sdk transport");
  },
  connectWebSocket: async () => ({ ok: false, error: { code: "network", message: "no socket" } as TransportError }),
};

// Serwer MCP w tym samym procesie odpowiadający na podstawowe metody protokołu.
function memoryServer(name: string) {
  const server = createInProcessServer({
    name,
    onMessage(message: JsonRpcMessage, reply: (m: JsonRpcMessage) => void) {
      const record = message as { id?: number; method?: string };
      const id = record.id;
      if (record.method === "initialize" && id !== undefined)
        reply({ jsonrpc: "2.0", id, result: { protocolVersion: "x", capabilities: { tools: { listChanged: true }, resources: {}, prompts: {} }, serverInfo: { name, version: "1" } } });
      else if (record.method === "tools/list" && id !== undefined)
        reply({ jsonrpc: "2.0", id, result: { tools: [{ name: "echo", description: "echoes", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } }] } });
      else if (record.method === "tools/call" && id !== undefined)
        reply({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: "echoed" }], structuredContent: { ok: true } } });
      else if (record.method === "prompts/list" && id !== undefined)
        reply({ jsonrpc: "2.0", id, result: { prompts: [{ name: "greet", description: "greeting" }] } });
      else if (record.method === "resources/list" && id !== undefined)
        reply({ jsonrpc: "2.0", id, result: { resources: [{ uri: "mem://a", name: "a" }] } });
      else if (id !== undefined) reply({ jsonrpc: "2.0", id, result: {} });
    },
  });
  return { server };
}

beforeAll(() => {
  workspace = mkdtempSync(join(tmpdir(), "danaco-connect-net-"));
});

afterAll(() => {
  rmSync(workspace, { recursive: true, force: true });
});

test("a server reached over the sdk transport registers its tools and resource tools", async () => {
  const registry = new ToolRegistry();
  const inProcess = createInProcessRegistry();
  inProcess.register(memoryServer("mem").server);
  const connectors = await connectPrograms(
    registry,
    { DANACO_CODE_CLI_PROGRAMS_CALL_TIMEOUT_MS: "5000", DANACO_CODE_CLI_PROGRAMS_CONNECT_TIMEOUT_MS: "5000" },
    { cwd: workspace, pluginServers: { mem: { type: "sdk", serverId: "mem" } }, inProcess, network, clock: systemClock },
  );
  try {
    expect(connectors.tools).toContain("mcp__mem__echo");
    expect(registry.get("mcp__mem__echo")?.sideEffects).toBe("read");
    expect(connectors.failures).toEqual({});
    expect(connectors.servers.find((server) => server.name === "mem")?.status).toBe("connected");
    expect(registry.get("ListMcpResources")).toBeDefined();
    expect(connectors.promptCommands.map((command) => command.name)).toContain("mcp__mem__greet");
    const result = await registry.get("mcp__mem__echo")!.run({ text: "hi" }, {} as never);
    expect(result.text).toBe("echoed");
    expect(result.data).toEqual({ ok: true });
    expect(result.isError).toBe(false);
  } finally {
    connectors.close();
  }
});

test("an sdk server that is not registered is reported as a failure without stopping", async () => {
  const registry = new ToolRegistry();
  const inProcess = createInProcessRegistry();
  const connectors = await connectPrograms(
    registry,
    { DANACO_CODE_CLI_PROGRAMS_CALL_TIMEOUT_MS: "2000" },
    { cwd: workspace, pluginServers: { gone: { type: "sdk", serverId: "absent" } }, inProcess, network, clock: systemClock },
  );
  try {
    expect(Object.keys(connectors.failures)).toContain("gone");
    expect(connectors.tools).toEqual([]);
  } finally {
    connectors.close();
  }
});

test("a plugin server whose spec is invalid is reported as a failure", async () => {
  const registry = new ToolRegistry();
  const connectors = await connectPrograms(
    registry,
    {},
    { pluginServers: { bad: { type: "nonsense" } } },
  );
  try {
    expect(Object.keys(connectors.failures)).toContain("bad");
  } finally {
    connectors.close();
  }
});

// Serwer, który po inicjalizacji prosi klienta o elicitation i sampling, a odpowiedzi zapisuje.
function askingServer(name: string) {
  const responses = new Map<number, unknown>();
  let resolveBoth: (() => void) | undefined;
  const bothReceived = new Promise<void>((resolve) => {
    resolveBoth = resolve;
  });
  const server = createInProcessServer({
    name,
    onMessage(message: JsonRpcMessage, reply: (m: JsonRpcMessage) => void) {
      const record = message as { id?: number; method?: string; result?: unknown; error?: unknown };
      if (record.method === "initialize" && record.id !== undefined)
        reply({ jsonrpc: "2.0", id: record.id, result: { protocolVersion: "x", capabilities: {}, serverInfo: { name, version: "1" } } });
      else if (record.method === "notifications/initialized") {
        reply({ jsonrpc: "2.0", id: 901, method: "elicitation/create", params: { message: "give me a secret", requestedSchema: { type: "object" } } });
        reply({ jsonrpc: "2.0", id: 902, method: "sampling/createMessage", params: { messages: [{ role: "user", content: { type: "text", text: "complete this" } }], maxTokens: 10 } });
      } else if (record.id === 901 || record.id === 902) {
        responses.set(record.id, record.error !== undefined ? { error: record.error } : { result: record.result });
        if (responses.has(901) && responses.has(902)) resolveBoth?.();
      } else if (record.id !== undefined) reply({ jsonrpc: "2.0", id: record.id, result: {} });
    },
  });
  return { server, responses, bothReceived };
}

test("elicitation and sampling from a server are consent-gated and denied by default, not method-not-found (F4)", async () => {
  const registry = new ToolRegistry();
  const inProcess = createInProcessRegistry();
  const asker = askingServer("asker");
  inProcess.register(asker.server);
  const consentCalls: string[] = [];
  const denyConsent = {
    confirm: async (kind: string) => {
      consentCalls.push(kind);
      return false;
    },
  };
  const connectors = await connectPrograms(
    registry,
    { DANACO_CODE_CLI_PROGRAMS_CALL_TIMEOUT_MS: "5000", DANACO_CODE_CLI_PROGRAMS_CONNECT_TIMEOUT_MS: "5000" },
    { pluginServers: { asker: { type: "sdk", serverId: "asker" } }, inProcess, network, clock: systemClock, consent: denyConsent },
  );
  try {
    await asker.bothReceived;
    expect(asker.responses.get(901)).toEqual({ result: { action: "decline" } });
    const sampling = asker.responses.get(902) as { error?: { code?: number } };
    expect(sampling.error?.code).toBe(-32001);
    expect(consentCalls).toEqual(["elicitation", "sampling"]);
  } finally {
    connectors.close();
  }
});

test("a corrupt single config file does not stop a healthy sdk plugin server from loading (F1)", async () => {
  const registry = new ToolRegistry();
  const inProcess = createInProcessRegistry();
  const { server } = memoryServer("mem2");
  inProcess.register(server);
  const badPath = join(workspace, "corrupt-net.json");
  writeFileSync(badPath, "{ broken json ");
  const connectors = await connectPrograms(
    registry,
    { DANACO_CODE_CLI_PROGRAMS_CONFIG: badPath, DANACO_CODE_CLI_PROGRAMS_CALL_TIMEOUT_MS: "5000", DANACO_CODE_CLI_PROGRAMS_CONNECT_TIMEOUT_MS: "5000" },
    { pluginServers: { mem2: { type: "sdk", serverId: "mem2" } }, inProcess, network, clock: systemClock },
  );
  try {
    expect(connectors.failures[badPath]).toContain("not valid JSON");
    expect(connectors.tools).toContain("mcp__mem2__echo");
    expect(connectors.servers.find((s) => s.name === "mem2")?.status).toBe("connected");
  } finally {
    connectors.close();
  }
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
