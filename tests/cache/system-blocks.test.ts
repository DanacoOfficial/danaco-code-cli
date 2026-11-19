// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy podziału promptu systemowego na bloki z zasięgiem.

import { expect, test } from "bun:test";
import { splitSystemBlocks, systemBlocksToParams } from "../../src/cache/system-blocks.ts";

const options = {
  boundaryMarker: "__BOUNDARY__",
  billingHeaderPrefix: "x-billing:",
  projectBlocks: new Set(["PROJECT"]),
  outcomesBlock: "OUTCOMES",
  globalStrategy: true,
  staticSeparator: "\n---\n",
};

test("system-blocks: with the boundary marker the static part becomes global blocks and the dynamic part an org block", () => {
  const split = splitSystemBlocks(["x-billing:1", "PROJECT", "OUTCOMES", "static-a", "__BOUNDARY__", "dyn-a", "dyn-b"], options);
  expect(split.boundaryFound).toBe(true);
  expect(split.blocks.map((b) => [b.kind, b.cacheScope])).toEqual([["billing", null], ["project", null], ["outcomes", null], ["static", "global"], ["dynamic", "org"]]);
  expect(split.blocks[4]?.text).toBe("dyn-a\n\ndyn-b");
});

test("system-blocks: more than one global block makes the dynamic block unscoped", () => {
  const split = splitSystemBlocks(["s1\n---\ns2", "__BOUNDARY__", "dyn"], options);
  expect(split.blocks.filter((b) => b.cacheScope === "global").length).toBe(2);
  expect(split.blocks.at(-1)?.cacheScope).toBeNull();
});

test("system-blocks: without the marker everything collapses to one org block and the project block keeps org scope", () => {
  const split = splitSystemBlocks(["PROJECT", "a", "b"], options);
  expect(split.boundaryFound).toBe(false);
  expect(split.blocks.map((b) => [b.kind, b.cacheScope])).toEqual([["project", "org"], ["plain", "org"]]);
});

test("system-blocks: skipping the global cache for the system prompt yields org scopes only", () => {
  const split = splitSystemBlocks(["a", "__BOUNDARY__", "b"], { ...options, skipGlobalCacheForSystemPrompt: true });
  expect(split.blocks.every((b) => b.cacheScope !== "global")).toBe(true);
});

test("system-blocks: without the global strategy no block carries a scope and the outcomes block requires billing and project", () => {
  const split = splitSystemBlocks(["OUTCOMES", "a"], { ...options, globalStrategy: false });
  expect(split.blocks.map((b) => b.kind)).toEqual(["plain"]);
  expect(split.blocks.every((b) => b.cacheScope === null)).toBe(true);
});

test("system-blocks: parameters carry cache_control only for scoped blocks and drop the scope field when refused", () => {
  const blocks = splitSystemBlocks(["x-billing:1", "s", "__BOUNDARY__", "d"], options).blocks;
  const params = systemBlocksToParams(blocks, { caching: true, ttl: "1h" });
  expect(params[0]?.cache_control).toBeUndefined();
  expect(JSON.stringify(params[1]?.cache_control)).toBe(JSON.stringify({ type: "ephemeral", ttl: "1h", scope: "global" }));
  expect(JSON.stringify(systemBlocksToParams(blocks, { caching: true, ttl: "1h", scopeRefused: true })[1]?.cache_control)).toBe(JSON.stringify({ type: "ephemeral", ttl: "1h" }));
  expect(systemBlocksToParams(blocks, { caching: false }).every((p) => p.cache_control === undefined)).toBe(true);
});
