// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/agents/budget.test.ts
// Responsibility:   Testy rozliczania budżetu agenta: zerowanie, sumowanie i wykrywanie przekroczeń.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { addSpent, emptySpent, exceededFields } from "@danaco-code-cli/engine/agents/budget.ts";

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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
