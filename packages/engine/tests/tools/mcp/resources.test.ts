// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/mcp/resources.test.ts
// Responsibility:   Testy opakowania narzędzi zasobów MCP w grupie src/tools/mcp: zestaw narzędzi, pusty port, rejestracja oraz odczyt wykazu i treści z portu testowego.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { ok } from "@danaco-code-cli/shared/index.ts";
import { ToolRegistry } from "@danaco-code-cli/engine/tools/tool.ts";
import { mcpTools, registerMcp, EMPTY_PROVIDER } from "@danaco-code-cli/engine/tools/mcp/index.ts";
import type { McpClientProvider } from "@danaco-code-cli/engine/tools/mcp/index.ts";
import type { McpClient } from "@danaco-code-cli/engine/programs/transport-types.ts";
import { toolContext } from "../toolctx.ts";

const fakeClient = {
  request: async (method: string) => {
    if (method === "resources/list") return ok({ resources: [{ uri: "mem://a", name: "A" }] });
    if (method === "resources/read") return ok({ contents: [{ uri: "mem://a", text: "hello" }] });
    return ok({});
  },
} as unknown as McpClient;

const provider: McpClientProvider = { serverNames: () => ["srv"], getClient: (name) => (name === "srv" ? fakeClient : undefined) };

test("mcpTools exposes the three MCP resource tools", () => {
  expect(mcpTools().map((tool) => tool.name)).toEqual(["ListMcpResources", "ReadMcpResource", "ReadMcpResourceDir"]);
});

test("ListMcpResources with the empty provider reports no resources", async () => {
  const list = mcpTools(EMPTY_PROVIDER).find((tool) => tool.name === "ListMcpResources");
  const result = await list!.run({}, toolContext());
  expect(result.text).toBe("No MCP resources available.");
});

test("ListMcpResources and ReadMcpResource read from the injected provider", async () => {
  const tools = mcpTools(provider);
  const list = await tools.find((tool) => tool.name === "ListMcpResources")!.run({}, toolContext());
  expect(list.text).toContain("srv · mem://a (A)");
  const read = await tools.find((tool) => tool.name === "ReadMcpResource")!.run({ server: "srv", uri: "mem://a" }, toolContext());
  expect(read.text).toBe("hello");
});

test("registerMcp registers the resource tools without a collision", () => {
  const registry = new ToolRegistry();
  registerMcp(registry, provider);
  for (const name of ["ListMcpResources", "ReadMcpResource", "ReadMcpResourceDir"]) expect(registry.get(name)?.sideEffects).toBe("read");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
