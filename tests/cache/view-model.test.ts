// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy modelu widoku panelu cache.

import { expect, test } from "bun:test";
import { cachePanelView } from "../../src/cache/view-model.ts";
import type { Block } from "../../src/cache/block.ts";
import type { CachePlan } from "../../src/cache/allocator.ts";

function block(id: string, segment: Block["segment"], tokens: number): Block {
  return { id, kind: "turn", text: "", tokens, hash: id, segment, pinned: false, age: 0 };
}

const blocks = [block("a", "T0", 600), block("b", "T1", 300), block("c", "T2", 100)];
const plan: CachePlan = { breakpoints: [{ index: 0, blockId: "a", ttl: "1h" }, { index: 2, blockId: "c", ttl: "5m" }], prefixHash: "p", totalTokens: 1000, expectedGain: 1, reasons: ["r"] };
const totals = { entries: 1, readTokens: 0, writeTokens: 0, savedUnits: 0, spentUnits: 0, hitRate: 0 };

test("view-model: segment bars sum to the total and carry marker counts", () => {
  const view = cachePanelView(blocks, plan, totals, undefined);
  expect(view.kind).toBe("cache-panel");
  expect(view.bars.map((b) => b.share)).toEqual([0.6, 0.3, 0.1]);
  expect(view.bars[0]?.breakpoints).toBe(1);
  expect(view.bars[2]?.breakpoints).toBe(1);
  expect(view.severity).toBe("info");
});

test("view-model: a lossy invalidation raises severity to warning", () => {
  const view = cachePanelView(blocks, plan, totals, { firstChanged: 1, changedBlockId: "b", reason: "edited", stablePrefixTokens: 600, lostTokens: 400 });
  expect(view.severity).toBe("warning");
  expect(view.breakpoints[0]?.segment).toBe("T0");
});
