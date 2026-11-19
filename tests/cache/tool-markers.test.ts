// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy znaczników na definicjach narzędzi.

import { expect, test } from "bun:test";
import { canMarkTool, markLastTool, stripToolMarkers } from "../../src/cache/tool-markers.ts";

const tools = [
  { name: "Read", input_schema: {}, cache_control: { type: "ephemeral" as const } },
  { name: "Lazy", input_schema: {}, defer_loading: true },
];

test("tool-markers: the marker lands on the last tool that may carry it and earlier markers are removed", () => {
  const marked = markLastTool(tools, { type: "ephemeral", ttl: "1h" });
  expect(marked[1]?.cache_control).toBeUndefined();
  expect(JSON.stringify(marked[0]?.cache_control)).toBe(JSON.stringify({ type: "ephemeral", ttl: "1h" }));
  expect(canMarkTool(tools[1]!)).toBe(false);
});

test("tool-markers: stripping removes every marker and does not mutate the input", () => {
  const stripped = stripToolMarkers(tools);
  expect(stripped.every((tool) => tool.cache_control === undefined)).toBe(true);
  expect(tools[0]?.cache_control).toBeDefined();
});
