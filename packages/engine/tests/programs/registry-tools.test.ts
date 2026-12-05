// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/programs/registry-tools.test.ts
// Responsibility:   Testy narzędzi modelu rejestru i łączników MCP: wyszukiwanie, wykaz, propozycje, odświeżanie i oczekiwanie; dane dostarcza mock runtime, a błędy I/O trafiają do wyniku jako isError.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { describe, expect, test } from "bun:test";
import { ok, err, systemClock } from "@danaco-code-cli/shared/index.ts";
import type { Result } from "@danaco-code-cli/shared/index.ts";
import { resolveConfig } from "@danaco-code-cli/config/index.ts";
import type { ToolContext, ToolDefinition } from "@danaco-code-cli/engine/tools/tool.ts";
import { registryTools } from "@danaco-code-cli/engine/programs/registry-tools.ts";
import type { ConnectorInfo, McpRegistryEntry, McpToolsRuntime } from "@danaco-code-cli/engine/programs/registry-tools.ts";

function context(): ToolContext {
  return {
    config: resolveConfig({}),
    env: {},
    clock: systemClock,
    signal: new AbortController().signal,
    cwd: "/w",
    session: { dir: "/w", id: "t" },
    emit: () => undefined,
    permission: async () => ({ behavior: "allow" }),
  };
}

function runtime(partial: Partial<McpToolsRuntime>): McpToolsRuntime {
  return {
    connectors: () => [],
    searchRegistry: async () => ok([]),
    refresh: async () => ok([]),
    waitForSettled: async () => undefined,
    ...partial,
  };
}

function toolByName(tools: ToolDefinition[], name: string): ToolDefinition {
  const found = tools.find((tool) => tool.name === name);
  if (found === undefined) throw new Error(`missing tool ${name}`);
  return found;
}

const connectors: ConnectorInfo[] = [
  { name: "browser", kind: "builtin", description: "drive a web browser" },
  { name: "proxy-github", kind: "proxy" },
];

describe("registryTools", () => {
  test("exposes the five registry and connector tools in the Danaco taxonomy", () => {
    const names = registryTools(runtime({})).map((tool) => tool.name).sort();
    expect(names).toEqual(["ListConnectors", "RefreshMcpTools", "SearchMcpRegistry", "SuggestConnectors", "WaitForMcpServers"]);
  });

  test("SearchMcpRegistry renders results and reports an empty match", async () => {
    const entries: McpRegistryEntry[] = [{ name: "gh", url: "https://gh", description: "GitHub" }];
    const tools = registryTools(runtime({ searchRegistry: async () => ok(entries) }));
    const hit = await toolByName(tools, "SearchMcpRegistry").run({ query: "gh" }, context());
    expect(hit.text).toContain("gh");
    expect(hit.text).toContain("https://gh");
    const emptyTools = registryTools(runtime({ searchRegistry: async () => ok([]) }));
    const miss = await toolByName(emptyTools, "SearchMcpRegistry").run({ query: "zz" }, context());
    expect(miss.text).toContain("No MCP registry");
  });

  test("SearchMcpRegistry surfaces a lookup failure as an error result", async () => {
    const tools = registryTools(runtime({ searchRegistry: async (): Promise<Result<McpRegistryEntry[], string>> => err("registry offline") }));
    const result = await toolByName(tools, "SearchMcpRegistry").run({ query: "x" }, context());
    expect(result.isError).toBe(true);
    expect(result.text).toBe("registry offline");
  });

  test("ListConnectors lists every connector and notes an empty set", async () => {
    const listed = await toolByName(registryTools(runtime({ connectors: () => connectors })), "ListConnectors").run({}, context());
    expect(listed.text).toContain("browser [builtin]");
    expect(listed.text).toContain("proxy-github [proxy]");
    const none = await toolByName(registryTools(runtime({})), "ListConnectors").run({}, context());
    expect(none.text).toContain("No connectors");
  });

  test("SuggestConnectors filters by task keywords and returns all with no task", async () => {
    const tools = registryTools(runtime({ connectors: () => connectors }));
    const matched = await toolByName(tools, "SuggestConnectors").run({ task: "open a web page" }, context());
    expect(matched.text).toContain("browser");
    expect(matched.text).not.toContain("proxy-github");
    const all = await toolByName(tools, "SuggestConnectors").run({}, context());
    expect(all.text).toContain("browser");
    expect(all.text).toContain("proxy-github");
  });

  test("RefreshMcpTools returns the tool count and reports a failure", async () => {
    const good = await toolByName(registryTools(runtime({ refresh: async () => ok(["mcp__a__x", "mcp__a__y"]) })), "RefreshMcpTools").run({}, context());
    expect(good.text).toContain("Refreshed 2");
    expect(good.isError).toBeUndefined();
    const bad = await toolByName(registryTools(runtime({ refresh: async (): Promise<Result<string[], string>> => err("boom") })), "RefreshMcpTools").run({}, context());
    expect(bad.isError).toBe(true);
  });

  test("WaitForMcpServers awaits the settle hook", async () => {
    let settled = false;
    const tools = registryTools(runtime({ waitForSettled: async () => { settled = true; } }));
    const result = await toolByName(tools, "WaitForMcpServers").run({}, context());
    expect(settled).toBe(true);
    expect(result.data).toEqual({ settled: true });
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
