// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy konektorów programów Danaco: rejestracja narzędzi serwerów MCP, odświeżanie wykazu,
// wyniki wywołań, awarie serwerów i odczyt pliku połączeń.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { connectPrograms, contentText, readServers } from "../../src/programs/connectors.ts";
import { ToolRegistry } from "../../src/tools/tool.ts";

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
  return { ...process.env, DANACO_PROGRAMS_CONFIG: path, DANACO_PROGRAMS_CONNECT_TIMEOUT_MS: "5000", DANACO_PROGRAMS_CALL_TIMEOUT_MS: "5000" };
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
  } catch (error) {
    connectors.close();
    throw error;
  }
  connectors.close();
});

test("without a connection file nothing is started and entries of other transports are skipped", async () => {
  const connectors = await connectPrograms(new ToolRegistry(), {});
  expect(connectors.tools).toEqual([]);
  const path = join(workspace, "mixed.json");
  writeFileSync(path, JSON.stringify({ mcpServers: { web: { type: "http", url: "http://x" }, local: { command: "run", args: ["a", 1], env: { A: "1", B: 2 } } } }));
  expect(readServers(path)).toEqual({ local: { command: "run", args: ["a"], env: { A: "1" } } });
});

test("a corrupt connection file is recorded as a failure instead of crashing connectPrograms (F1)", async () => {
  const badPath = join(workspace, "corrupt-servers.json");
  writeFileSync(badPath, "{ this is not valid json ");
  const registry = new ToolRegistry();
  const connectors = await connectPrograms(registry, { DANACO_PROGRAMS_CONFIG: badPath });
  try {
    expect(connectors.failures[badPath]).toContain("not valid JSON");
    expect(connectors.tools).toEqual([]);
  } finally {
    connectors.close();
  }
});

test("a missing connection file is ignored without a failure (F1)", async () => {
  const missing = join(workspace, "no-such-servers.json");
  const registry = new ToolRegistry();
  const connectors = await connectPrograms(registry, { DANACO_PROGRAMS_CONFIG: missing });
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
