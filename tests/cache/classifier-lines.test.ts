// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy linii klasyfikatora: budowa linii, przeżywający znacznik i klasyfikacja wyniku.

import { expect, test } from "bun:test";
import { createHasher } from "../../src/cache/prefix.ts";
import { buildLine, classifyOutcome, findSurvivingMarker } from "../../src/cache/classifier-lines.ts";
import type { LineBlock } from "../../src/cache/classifier-lines.ts";

const hasher = createHasher("sha256");
const blocks: LineBlock[] = [
  { text: "SYS", region: "system", marked: true },
  { text: "MD", region: "project_md", marked: false },
  { text: "t1", region: "transcript", role: "user", marked: false },
  { text: "t2", region: "transcript", role: "assistant", marked: true },
];

test("classifier-lines: the line records block ends, prefix hashes and reclassifies the last transcript marker as action", () => {
  const line = buildLine(blocks, hasher);
  expect(line.blockEnds.length).toBe(4);
  expect(line.breakpoints.map((b) => b.region)).toEqual(["system", "action"]);
  expect(line.breakpoints[0]?.offset).toBe(3);
  expect(line.text.startsWith("SYSMD\u0000user\u0000t1")).toBe(true);
});

test("classifier-lines: a marker survives when prefix and edges match, and edge movement is detected", () => {
  const previous = buildLine(blocks, hasher);
  const same = buildLine(blocks, hasher);
  const survived = findSurvivingMarker(previous.breakpoints, same, hasher);
  expect(survived.region).toBe("action");
  expect(survived.blocksBack).toBe(0);
  const moved = buildLine([{ text: "SY", region: "system", marked: true }, { text: "S", region: "system", marked: false }, ...blocks.slice(1)], hasher);
  const result = findSurvivingMarker(previous.breakpoints, moved, hasher);
  expect(result.edgesMoved).toBe(true);
  const changed = buildLine([{ text: "OTHER", region: "system", marked: true }], hasher);
  expect(findSurvivingMarker(previous.breakpoints, changed, hasher).region).toBe("none");
});

test("classifier-lines: outcomes distinguish first write, dropped read and rewriting half of the prompt", () => {
  expect(classifyOutcome(undefined, 0, 5000, 100)).toBe("first_write");
  expect(classifyOutcome(5000, 1000, 100, 100)).toBe("read_dropped");
  expect(classifyOutcome(5000, 5000, 6000, 100)).toBe("rewrote_half");
  expect(classifyOutcome(5000, 5000, 10, 100)).toBeUndefined();
});
