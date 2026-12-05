// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cache/system-blocks.test.ts
// Responsibility:   Testy podziału promptu systemowego na bloki z zasięgiem.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { cacheControlFor, composeSystemPrompt, parseSystemPrompt, splitSystemBlocks, systemBlocksToParams, wireTtl } from "@danaco-code-cli/engine/cache/system-blocks.ts";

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

test("system-blocks: the boundary marker keeps the global scope for static blocks, without it the blocks are org", () => {
  const marked = splitSystemBlocks(["a", "__BOUNDARY__", "b"], options);
  expect(marked.blocks.map((b) => [b.text, b.cacheScope])).toEqual([["a", "global"], ["b", "org"]]);
  const plain = splitSystemBlocks(["a", "b"], options);
  expect(plain.blocks.map((b) => [b.text, b.cacheScope])).toEqual([["a\n\nb", "org"]]);
});

test("system-blocks: without the global strategy no block carries a scope and the outcomes block requires billing and project", () => {
  const split = splitSystemBlocks(["OUTCOMES", "a"], { ...options, globalStrategy: false });
  expect(split.blocks.map((b) => b.kind)).toEqual(["plain"]);
  expect(split.blocks.every((b) => b.cacheScope === null)).toBe(true);
});

test("system-blocks: a composed prompt parses back into the static part, the marker, the dynamic part and the instructions", () => {
  const text = composeSystemPrompt({ stable: ["base", "catalog"], dynamic: ["Working directory: /w"], instructions: "# rules" }, "__BOUNDARY__");
  expect(text).toBe("base\n\ncatalog\n__BOUNDARY__\nWorking directory: /w\n\nProject instructions:\n\n# rules");
  const parsed = parseSystemPrompt(text, "__BOUNDARY__");
  expect(parsed.parts).toEqual(["base\n\ncatalog", "__BOUNDARY__", "Working directory: /w", "Project instructions:\n\n# rules"]);
  expect(parsed.instructions).toEqual(["Project instructions:\n\n# rules"]);
  expect(composeSystemPrompt({ stable: ["base"], dynamic: ["d"], instructions: " \n" }, "__BOUNDARY__")).toBe("base\n__BOUNDARY__\nd");
});

test("system-blocks: instruction segments T0, T1 and T2 parse back into separate instruction blocks behind the header", () => {
  const text = composeSystemPrompt({ stable: ["base"], dynamic: ["d"], instructions: ["# user", " ", "# project", "# auto memory"] }, "__BOUNDARY__");
  const parsed = parseSystemPrompt(text, "__BOUNDARY__");
  expect(parsed.instructions).toEqual(["Project instructions:\n\n# user", "# project", "# auto memory"]);
  expect(parsed.parts.slice(3)).toEqual(parsed.instructions);
  const blocks = splitSystemBlocks(parsed.parts, { ...options, instructionBlocks: new Set(parsed.instructions) }).blocks;
  expect(blocks.map((block) => [block.kind, block.text])).toEqual([
    ["static", "base"],
    ["dynamic", "d"],
    ["instructions", "Project instructions:\n\n# user"],
    ["instructions", "# project"],
    ["instructions", "# auto memory"],
  ]);
  expect(blocks.some((block) => block.text.includes("__INSTRUCTIONS_SEGMENT_BOUNDARY__"))).toBe(false);
});

test("system-blocks: the marker counts only on a line of its own and a prompt without it stays one part", () => {
  expect(parseSystemPrompt("a __BOUNDARY__ b", "__BOUNDARY__").parts).toEqual(["a __BOUNDARY__ b"]);
  expect(parseSystemPrompt("x __BOUNDARY__\nstatic\n__BOUNDARY__\ndyn", "__BOUNDARY__").parts).toEqual(["x __BOUNDARY__\nstatic", "__BOUNDARY__", "dyn"]);
  expect(parseSystemPrompt("plain", "__BOUNDARY__")).toEqual({ parts: ["plain"], instructions: [] });
});

test("system-blocks: instruction blocks close the list without a scope in every strategy", () => {
  const parts = ["static", "__BOUNDARY__", "dyn", "Project instructions:\n\nX"];
  const instructionBlocks = new Set(["Project instructions:\n\nX"]);
  for (const variant of [{}, { globalStrategy: false }]) {
    const blocks = splitSystemBlocks(parts, { ...options, instructionBlocks, ...variant }).blocks;
    expect(blocks.at(-1)).toEqual({ text: "Project instructions:\n\nX", cacheScope: null, kind: "instructions" });
    expect(blocks.filter((block) => block.kind === "instructions")).toHaveLength(1);
  }
  const global = splitSystemBlocks(parts, { ...options, instructionBlocks }).blocks;
  expect(global.map((block) => [block.kind, block.cacheScope])).toEqual([["static", "global"], ["dynamic", "org"], ["instructions", null]]);
});

test("system-blocks: parameters carry cache_control only for scoped blocks and drop the scope field when refused", () => {
  const blocks = splitSystemBlocks(["x-billing:1", "s", "__BOUNDARY__", "d"], options).blocks;
  const params = systemBlocksToParams(blocks, { caching: true, ttl: "1h" });
  expect(params[0]?.cache_control).toBeUndefined();
  expect(JSON.stringify(params[1]?.cache_control)).toBe(JSON.stringify({ type: "ephemeral", ttl: "1h", scope: "global" }));
  expect(JSON.stringify(systemBlocksToParams(blocks, { caching: true, ttl: "1h", scopeRefused: true })[1]?.cache_control)).toBe(JSON.stringify({ type: "ephemeral", ttl: "1h" }));
  expect(systemBlocksToParams(blocks, { caching: false }).every((p) => p.cache_control === undefined)).toBe(true);
});

test("system-blocks: ttl 5m is not sent on the wire, as Ste of the prototype adds ttl only for 1h", () => {
  const blocks = splitSystemBlocks(["s", "__BOUNDARY__", "d"], options).blocks;
  const params = systemBlocksToParams(blocks, { caching: true, ttl: "5m" });
  expect(params.map((p) => p.cache_control)).toEqual([{ type: "ephemeral", scope: "global" }, { type: "ephemeral" }]);
  expect(cacheControlFor("org", "1h", false)).toEqual({ type: "ephemeral", ttl: "1h" });
  expect(cacheControlFor("global", undefined, true)).toEqual({ type: "ephemeral" });
  expect([wireTtl("5m"), wireTtl("1h"), wireTtl(undefined)]).toEqual([undefined, "1h", undefined]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
