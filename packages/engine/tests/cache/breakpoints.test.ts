// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cache/breakpoints.test.ts
// Responsibility:   Testy doboru znaczników programowaniem dynamicznym: stabilne granice, limit i przypięcia.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { createCostModel } from "@danaco-code-cli/engine/cache/cost-model.ts";
import { segmentStability, selectBreakpoints } from "@danaco-code-cli/engine/cache/breakpoints.ts";
import type { Block, Segment } from "@danaco-code-cli/engine/cache/block.ts";

const cost = createCostModel({ read: 0.1, write5m: 1.25, write1h: 2 });
const model = segmentStability({ T0: 0.95, T1: 0.8, T2: 0.4 });

function block(id: string, segment: Segment, tokens: number): Block {
  return { id, kind: "turn", tokens, hash: id, segment, pinned: false, age: 0 };
}

const blocks = [block("a", "T0", 4000), block("b", "T0", 2000), block("c", "T1", 3000), block("d", "T2", 500), block("e", "T2", 300)];

test("breakpoints: no blocks or zero markers yields an empty plan", () => {
  expect(selectBreakpoints([], model, cost, { maxBreakpoints: 4, expectedReads: 3, pins: [], writeTtl: "5m" }).positions).toEqual([]);
  expect(selectBreakpoints(blocks, model, cost, { maxBreakpoints: 0, expectedReads: 3, pins: [], writeTtl: "5m" }).positions).toEqual([]);
});

test("breakpoints: DP places markers at stable boundaries within the limit", () => {
  const plan = selectBreakpoints(blocks, model, cost, { maxBreakpoints: 4, expectedReads: 5, pins: [], writeTtl: "5m" });
  expect(plan.positions.length).toBeLessThanOrEqual(4);
  expect(plan.positions).toContain(1);
  expect(plan.expectedGain).toBeGreaterThan(0);
  for (let i = 1; i < plan.positions.length; i++) expect(plan.positions[i]!).toBeGreaterThan(plan.positions[i - 1]!);
});

test("breakpoints: few reads do not justify writing unstable blocks", () => {
  const plan = selectBreakpoints(blocks, model, cost, { maxBreakpoints: 4, expectedReads: 1, pins: [], writeTtl: "5m" });
  expect(plan.positions).not.toContain(4);
});

test("breakpoints: operator pins are always included in the plan", () => {
  const plan = selectBreakpoints(blocks, model, cost, { maxBreakpoints: 2, expectedReads: 5, pins: [4], writeTtl: "5m" });
  expect(plan.positions).toContain(4);
  expect(plan.positions.length).toBeLessThanOrEqual(2);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
