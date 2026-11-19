// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy klasyfikacji bloków do segmentów T0, T1 i T2.

import { expect, test } from "bun:test";
import { classify, orderedBySegment, segmentBoundaries } from "../../src/cache/segments.ts";
import type { Block } from "../../src/cache/block.ts";

const rules = { t1MinAgeTurns: 3 };

test("segments: tools and system are classified as T0", () => {
  expect(classify({ id: "a", kind: "tool", text: "" }, rules)).toBe("T0");
  expect(classify({ id: "b", kind: "system", text: "" }, rules)).toBe("T0");
});

test("segments: project context is T1, old turns T1, fresh turns T2", () => {
  expect(classify({ id: "c", kind: "context", text: "" }, rules)).toBe("T1");
  expect(classify({ id: "d", kind: "turn", text: "", age: 5 }, rules)).toBe("T1");
  expect(classify({ id: "e", kind: "turn", text: "", age: 1 }, rules)).toBe("T2");
});

function block(id: string, segment: Block["segment"]): Block {
  return { id, kind: "turn", text: "", tokens: 1, hash: id, segment, pinned: false, age: 0 };
}

test("segments: boundaries are detected and ordering is validated", () => {
  const blocks = [block("1", "T0"), block("2", "T0"), block("3", "T1"), block("4", "T2")];
  expect(orderedBySegment(blocks)).toBe(true);
  expect(segmentBoundaries(blocks)).toEqual([2, 3]);
  expect(orderedBySegment([block("1", "T2"), block("2", "T0")])).toBe(false);
});
