// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy modelu kosztu cache.

import { expect, test } from "bun:test";
import { createCostModel } from "../../src/cache/cost-model.ts";

const model = createCostModel({ read: 0.1, write5m: 1.25, write1h: 2 });

test("cost-model: read cost, write cost and saving per read", () => {
  expect(model.readCost(1000)).toBe(100);
  expect(model.writeCost(1000, "5m")).toBe(1250);
  expect(model.writeCost(1000, "1h")).toBe(2000);
  expect(model.savingPerRead(1000)).toBe(900);
});

test("cost-model: multipliers are returned as a copy", () => {
  const copy = model.multipliers();
  copy.read = 0.5;
  expect(model.readCost(10)).toBe(1);
});
