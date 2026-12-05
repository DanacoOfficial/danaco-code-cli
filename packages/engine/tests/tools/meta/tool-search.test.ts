// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/meta/tool-search.test.ts
// Responsibility:   Testy narzędzia ToolSearch: formy zapytania (select, +wymagane, słowa kluczowe), limit wyników, blok <functions>, katalog pusty i stan serwerów MCP.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { createToolSearchTool, matchTools, TOOL_SEARCH } from "@danaco-code-cli/engine/tools/meta/tool-search.ts";
import type { DeferredTool } from "@danaco-code-cli/engine/tools/meta/tool-search.ts";
import { toolContext } from "../toolctx.ts";

const CATALOG: DeferredTool[] = [
  { name: "EnterWorktree", description: "Create an isolated git worktree", parameters: { type: "object", properties: { name: { type: "string" } } } },
  { name: "ExitWorktree", description: "Leave a worktree session" },
  { name: "ReadMcpResourceTool", description: "Reads a resource from an MCP server" },
  { name: "SendMessage", description: "Send a message to another agent" },
];

const deps = { catalog: () => CATALOG, pendingServers: () => ["slow-server"], failedServers: () => [{ name: "broken", error: "timeout" }] };

test("select: picks tools by exact name in query order", () => {
  const matched = matchTools("select:ExitWorktree,EnterWorktree", CATALOG).map((tool) => tool.name);
  expect(matched).toEqual(["ExitWorktree", "EnterWorktree"]);
});

test("keyword query ranks name matches above description matches", () => {
  const matched = matchTools("worktree", CATALOG).map((tool) => tool.name);
  expect(matched).toEqual(["EnterWorktree", "ExitWorktree"]);
});

test("+term requires the term in the name", () => {
  const matched = matchTools("+mcp resource", CATALOG).map((tool) => tool.name);
  expect(matched).toEqual(["ReadMcpResourceTool"]);
});

test("ToolSearch returns matches, totals, server state and a functions block", async () => {
  const result = await createToolSearchTool(deps).run({ query: "select:EnterWorktree", max_results: 5 }, toolContext());
  const data = result.data as Record<string, unknown>;
  expect(data["matches"]).toEqual(["EnterWorktree"]);
  expect(data["total_deferred_tools"]).toBe(4);
  expect(data["pending_mcp_servers"]).toEqual(["slow-server"]);
  expect(data["failed_mcp_servers"]).toEqual([{ name: "broken", error: "timeout" }]);
  expect(result.text).toContain("<functions>");
  expect(result.text).toContain("\"name\":\"EnterWorktree\"");
});

test("max_results caps the number of returned definitions", async () => {
  const result = await createToolSearchTool(deps).run({ query: "worktree", max_results: 1 }, toolContext());
  expect((result.data as Record<string, unknown>)["matches"]).toEqual(["EnterWorktree"]);
});

test("an empty catalog yields no matches and an empty functions block", async () => {
  const result = await createToolSearchTool().run({ query: "anything", max_results: 5 }, toolContext());
  expect((result.data as Record<string, unknown>)["total_deferred_tools"]).toBe(0);
  expect(result.text).toContain("<functions>\n</functions>");
});

test("the ToolSearch schema requires query and max_results and is read-only", () => {
  const tool = createToolSearchTool();
  expect(tool.name).toBe(TOOL_SEARCH);
  expect(tool.inputSchema.required).toEqual(["query", "max_results"]);
  expect(tool.sideEffects).toBe("read");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
