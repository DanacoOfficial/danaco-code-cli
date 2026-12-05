// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cache/view-model.test.ts
// Responsibility:   Testy modelu widoku panelu cache.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { cachePanelView } from "@danaco-code-cli/engine/cache/view-model.ts";
import { createCostModel } from "@danaco-code-cli/engine/cache/cost-model.ts";
import { reduceCacheEvents } from "@danaco-code-cli/engine/cache/status.ts";
import type { Block } from "@danaco-code-cli/engine/cache/block.ts";
import type { CachePlan } from "@danaco-code-cli/engine/cache/allocator.ts";
import type { RequestSnapshot } from "@danaco-code-cli/engine/cache/request-snapshot.ts";

function block(id: string, segment: Block["segment"], tokens: number): Block {
  return { id, kind: "turn", tokens, hash: id, segment, pinned: false, age: 0 };
}

const blocks = [block("a", "T0", 600), block("b", "T1", 300), block("c", "T2", 100)];
const snapshot: RequestSnapshot = {
  at: 0,
  blocks,
  markers: [
    { where: "tools", index: 0, block: 0, ttl: "1h" },
    { where: "messages", index: 0, block: 2, ttl: "5m" },
  ],
  estimatedTokens: 1000,
};
const plan: CachePlan = { breakpoints: [{ index: 0, blockId: "a", ttl: "1h" }, { index: 2, blockId: "c", ttl: "5m" }], prefixHash: "p", totalTokens: 1000, expectedGain: 1, reasons: ["r"] };
const status = reduceCacheEvents([], { planner: "prototype", cost: createCostModel({ read: 0.1, write5m: 1.25, write1h: 2 }), now: 0 });
const forecast = { gapSeconds: null, expectedReads: 0, samples: 0, charsPerToken: 3.6 };

test("view-model: segment bars sum to the total and carry marker counts", () => {
  const view = cachePanelView({ status, snapshot, plan, invalidation: undefined, simulation: undefined, forecast });
  expect(view.kind).toBe("cache-panel");
  expect(view.bars.map((b) => b.share)).toEqual([0.6, 0.3, 0.1]);
  expect(view.bars[0]?.breakpoints).toBe(1);
  expect(view.bars[2]?.breakpoints).toBe(1);
  expect(view.markers.map((marker) => [marker.blockId, marker.segment])).toEqual([
    ["a", "T0"],
    ["c", "T2"],
  ]);
  expect(view.severity).toBe("info");
});

test("view-model: a lossy invalidation raises severity to warning and an append does not", () => {
  const lossy = cachePanelView({ status, snapshot, plan, invalidation: { firstChanged: 1, changedBlockId: "b", reason: "edited", stablePrefixTokens: 600, lostTokens: 400 }, simulation: undefined, forecast });
  expect(lossy.severity).toBe("warning");
  const appended = cachePanelView({ status, snapshot, plan, invalidation: { firstChanged: 3, changedBlockId: "d", reason: "appended", stablePrefixTokens: 1000, lostTokens: 0 }, simulation: undefined, forecast });
  expect(appended.severity).toBe("info");
});

test("view-model: without a request snapshot the panel has no markers and empty bars", () => {
  const view = cachePanelView({ status, snapshot: undefined, plan: undefined, invalidation: undefined, simulation: undefined, forecast });
  expect(view.markers).toEqual([]);
  expect(view.bars.map((bar) => bar.tokens)).toEqual([0, 0, 0]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
