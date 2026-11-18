// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { expect, test } from "bun:test";
import { createCostModel } from "./cost-model.ts";

const model = createCostModel({ read: 0.1, write5m: 1.25, write1h: 2 });

test("koszt odczytu, zapisu i oszczednosc na odczycie", () => {
  expect(model.readCost(1000)).toBe(100);
  expect(model.writeCost(1000, "5m")).toBe(1250);
  expect(model.writeCost(1000, "1h")).toBe(2000);
  expect(model.savingPerRead(1000)).toBe(900);
});

test("mnozniki sa kopiowane", () => {
  const copy = model.multipliers();
  copy.read = 0.5;
  expect(model.readCost(10)).toBe(1);
});
