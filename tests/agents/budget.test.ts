// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy rozliczania budżetu agenta: zerowanie, sumowanie i wykrywanie przekroczeń.

import { expect, test } from "bun:test";
import { addSpent, emptySpent, exceededFields } from "../../src/agents/budget.ts";

test("emptySpent returns a zeroed usage counter", () => {
  expect(emptySpent()).toEqual({ tokens: 0, costUsd: 0, toolCalls: 0, wallclockSeconds: 0 });
});

test("addSpent adds the partial usage onto the running total", () => {
  const spent = addSpent(emptySpent(), { tokens: 10, toolCalls: 1 });
  expect(spent.tokens).toBe(10);
  expect(spent.toolCalls).toBe(1);
  expect(spent.costUsd).toBe(0);
});

test("exceededFields reports nothing when no budget is set", () => {
  const spent = { tokens: 1000000, costUsd: 1000, toolCalls: 1000, wallclockSeconds: 1000 };
  expect(exceededFields(spent, undefined)).toEqual([]);
});

test("exceededFields reports the fields that passed the budget", () => {
  const spent = { tokens: 100, costUsd: 0, toolCalls: 0, wallclockSeconds: 0 };
  const over = exceededFields(spent, { tokens: 50 });
  expect(over).toEqual(["tokens"]);
});
