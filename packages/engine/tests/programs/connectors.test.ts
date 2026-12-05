// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/programs/connectors.test.ts
// Responsibility:   Testy konektorów programów Danaco: rejestracja narzędzi serwerów MCP, odświeżanie wykazu, wyniki wywołań, awarie serwerów i odczyt pliku połączeń.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { connectPrograms, contentText, readServers } from "@danaco-code-cli/engine/programs/connectors.ts";
import { createInProcessRegistry, createInProcessServer } from "@danaco-code-cli/engine/programs/transport-sdk.ts";
import type { JsonRpcMessage } from "@danaco-code-cli/engine/programs/transport-types.ts";
import { ToolRegistry } from "@danaco-code-cli/engine/tools/tool.ts";

let workspace = "";
const SERVER = join(import.meta.dir, "fake-mcp-server.ts");

beforeAll(() => {
  workspace = mkdtempSync(join(tmpdir(), "danaco-programs-"));
});

afterAll(() => {
  rmSync(workspace, { recursive: true, force: true });
});

// Zapisuje plik połączeń z podanymi serwerami i zwraca środowisko wskazujące ten plik.
function configWith(servers: Record<string, unknown>): Record<string, string | undefined> {
  const path = join(workspace, "servers-" + Object.keys(servers).join("-") + ".json");
  writeFileSync(path, JSON.stringify({ mcpServers: servers }));
  return { ...process.env, DANACO_CODE_CLI_PROGRAMS_CONFIG: path, DANACO_CODE_CLI_PROGRAMS_CONNECT_TIMEOUT_MS: "5000", DANACO_CODE_CLI_PROGRAMS_CALL_TIMEOUT_MS: "5000" };
}

const context = {} as never;

test("the tools of a connected server are registered under their MCP names, including later pages", async () => {
  const registry = new ToolRegistry();
  const connectors = await connectPrograms(registry, configWith({ fake: { type: "stdio", command: process.execPath, args: [SERVER] } }));
  try {
    expect(connectors.tools).toEqual(["mcp__fake__echo", "mcp__fake__exit", "mcp__fake__expose", "mcp__fake__fail"]);
    expect(connectors.failures).toEqual({});
    expect(registry.get("mcp__fake__echo")?.sideEffects).toBe("read");
    expect(registry.get("mcp__fake__fail")?.sideEffects).toBe("exec");
  } finally {
    connectors.close();
  }
});

test("a tool the server exposes later is registered after its list-changed notification", async () => {
  const registry = new ToolRegistry();
  const connectors = await connectPrograms(registry, configWith({ fake: { command: process.execPath, args: [SERVER] } }));
  try {
    expect(registry.get("mcp__fake__late")).toBeUndefined();
    await registry.get("mcp__fake__expose")!.run({}, context);
    await connectors.settled();
    expect(registry.get("mcp__fake__late")).toBeDefined();
    expect(connectors.tools).toContain("mcp__fake__late");
  } finally {
    connectors.close();
  }
});

test("a tool call returns the text of the result, the structured content and a mention of other blocks", async () => {
  const registry = new ToolRegistry();
  const connectors = await connectPrograms(registry, configWith({ fake: { command: process.execPath, args: [SERVER] } }));
  try {
    const result = await registry.get("mcp__fake__echo")!.run({ text: "hi" }, context);
    expect(result.text).toBe("echo: hi\n[resource r file:///r]");
    expect(result.data).toEqual({ text: "hi" });
    expect(result.isError).toBe(false);
    await expect(registry.get("mcp__fake__fail")!.run({}, context)).rejects.toThrow("tool failed");
  } finally {
    connectors.close();
  }
});

test("a server that exits makes later calls fail with its error output instead of waiting", async () => {
  const registry = new ToolRegistry();
  const connectors = await connectPrograms(registry, configWith({ fake: { command: process.execPath, args: [SERVER] } }));
  try {
    await expect(registry.get("mcp__fake__exit")!.run({}, context)).rejects.toThrow("server crashed on purpose");
    const after = await registry.get("mcp__fake__echo")!.run({ text: "x" }, context);
    expect(after.isError).toBe(true);
  } finally {
    connectors.close();
  }
});

test("a server that cannot start is reported as a failure and does not stop the others", async () => {
  const registry = new ToolRegistry();
  const connectors = await connectPrograms(registry, configWith({ broken: { command: join(workspace, "missing-program") }, fake: { command: process.execPath, args: [SERVER] } }));
  try {
    expect(Object.keys(connectors.failures)).toEqual(["broken"]);
    expect(connectors.tools).toContain("mcp__fake__echo");
  } finally {
    connectors.close();
  }
});

test("without a connection file nothing is started and entries of other transports are skipped", async () => {
  const connectors = await connectPrograms(new ToolRegistry(), {});
  expect(connectors.tools).toEqual([]);
  const path = join(workspace, "mixed.json");
  writeFileSync(path, JSON.stringify({ mcpServers: { web: { type: "http", url: "http://x" }, local: { command: "run", args: ["a", 1], env: { A: "1", B: 2 } } } }));
  expect(readServers(path)).toEqual({ local: { command: "run", args: ["a"], env: { A: "1" } } });
});

test("a corrupt connection file is recorded as a failure instead of crashing connectPrograms", async () => {
  const badPath = join(workspace, "corrupt-servers.json");
  writeFileSync(badPath, "{ this is not valid json ");
  const registry = new ToolRegistry();
  const connectors = await connectPrograms(registry, { DANACO_CODE_CLI_PROGRAMS_CONFIG: badPath });
  try {
    expect(connectors.failures[badPath]).toContain("not valid JSON");
    expect(connectors.tools).toEqual([]);
  } finally {
    connectors.close();
  }
});

test("a missing connection file is ignored without a failure", async () => {
  const missing = join(workspace, "no-such-servers.json");
  const registry = new ToolRegistry();
  const connectors = await connectPrograms(registry, { DANACO_CODE_CLI_PROGRAMS_CONFIG: missing });
  try {
    expect(connectors.failures).toEqual({});
    expect(connectors.tools).toEqual([]);
  } finally {
    connectors.close();
  }
});

test("contentText joins text blocks and names the other block types", () => {
  expect(contentText([{ type: "text", text: "a" }, { type: "image", data: "x" }])).toBe("a\n[image]");
  expect(contentText("x")).toBe("");
});

// Serwer w procesie odpowiadający wskazanymi wynikami na `initialize` i `tools/list`.
function scriptedServer(name: string, results: { initialize: unknown; toolsList: unknown }) {
  return createInProcessServer({
    name,
    onMessage(message: JsonRpcMessage, reply: (response: JsonRpcMessage) => void) {
      const { id, method } = message as { id?: number; method?: string };
      if (id === undefined) return;
      const result = method === "initialize" ? results.initialize : method === "tools/list" ? results.toolsList : {};
      reply({ jsonrpc: "2.0", id, result });
    },
  });
}

const goodInit = { protocolVersion: "x", capabilities: { tools: {} }, serverInfo: { name: "s", version: "1" } };

test("a network server with a null initialize result is a failure and does not stop the others", async () => {
  const inProcess = createInProcessRegistry();
  inProcess.register(scriptedServer("bad", { initialize: null, toolsList: {} }));
  inProcess.register(scriptedServer("good", { initialize: goodInit, toolsList: { tools: [{ name: "echo", inputSchema: { type: "object" } }] } }));
  const registry = new ToolRegistry();
  const connectors = await connectPrograms(
    registry,
    { DANACO_CODE_CLI_PROGRAMS_CALL_TIMEOUT_MS: "2000" },
    { pluginServers: { bad: { type: "sdk", serverId: "bad" }, good: { type: "sdk", serverId: "good" } }, inProcess },
  );
  try {
    expect(Object.keys(connectors.failures)).toEqual(["bad"]);
    expect(connectors.servers.find((server) => server.name === "bad")?.status).toBe("failed");
    expect(connectors.provider.serverNames()).toEqual(["good"]);
    expect(connectors.tools).toContain("mcp__good__echo");
  } finally {
    connectors.close();
  }
});

test("a null or malformed tools/list result registers no tools and keeps the server connected", async () => {
  const inProcess = createInProcessRegistry();
  inProcess.register(scriptedServer("nulled", { initialize: goodInit, toolsList: null }));
  inProcess.register(scriptedServer("mixed", { initialize: goodInit, toolsList: { tools: [null, { name: 7 }, { name: "ok", inputSchema: { type: "object" } }] } }));
  const connectors = await connectPrograms(
    new ToolRegistry(),
    { DANACO_CODE_CLI_PROGRAMS_CALL_TIMEOUT_MS: "2000" },
    { pluginServers: { nulled: { type: "sdk", serverId: "nulled" }, mixed: { type: "sdk", serverId: "mixed" } }, inProcess },
  );
  try {
    expect(connectors.failures).toEqual({});
    expect(connectors.tools).toEqual(["mcp__mixed__ok"]);
  } finally {
    connectors.close();
  }
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
