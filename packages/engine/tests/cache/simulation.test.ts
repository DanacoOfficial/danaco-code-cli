// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cache/simulation.test.ts
// Responsibility:   Testy symulacji scenariuszy względem planu bazowego.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { createAllocator } from "@danaco-code-cli/engine/cache/allocator.ts";
import { createEstimator } from "@danaco-code-cli/engine/cache/estimator.ts";
import { createForecast } from "@danaco-code-cli/engine/cache/forecast.ts";
import { resolveCacheKeys } from "@danaco-code-cli/engine/cache/keys.ts";
import { simulate } from "@danaco-code-cli/engine/cache/simulation.ts";

const keys = resolveCacheKeys({});
const forecast = createForecast(0.5);
forecast.observe(0);
forecast.observe(60000);
const allocator = createAllocator(keys, createEstimator(keys.charsPerToken, keys.forecastAlpha), forecast);
const input = {
  blocks: allocator.prepare([
    { id: "tools", kind: "tool", text: "t".repeat(20000) },
    { id: "system", kind: "system", text: "s".repeat(8000) },
    { id: "project", kind: "context", text: "p".repeat(12000) },
    { id: "new", kind: "turn", text: "n".repeat(800), age: 0 },
  ]),
};

test("simulation: compares scenarios against the baseline plan", () => {
  const result = simulate(allocator, input, [
    { label: "pin new", pins: ["new"] },
    { label: "economical", policy: "economical" },
    { label: "aggressive", policy: "aggressive" },
  ]);
  expect(result).toBeDefined();
  if (result === undefined) return;
  expect(result.rows.length).toBe(3);
  expect(result.rows[1]!.breakpoints).toBeLessThanOrEqual(2);
  expect(result.rows[2]!.breakpoints).toBeGreaterThanOrEqual(result.rows[1]!.breakpoints);
});

test("simulation: the plan read from a request is the first row and is measured against the baseline", () => {
  const observed = allocator.describe(input.blocks, [{ index: 3, ttl: "5m" }]);
  const result = simulate(allocator, input, [{ label: "economical", policy: "economical" }], { label: "prototype", plan: observed });
  expect(result?.rows.map((row) => row.label)).toEqual(["prototype", "economical"]);
  expect(result?.rows[0]?.breakpoints).toBe(1);
  expect(result?.rows[0]?.deltaGain).toBeCloseTo(observed.expectedGain - (result?.baseline.expectedGain ?? 0));
});

test("simulation: invalid baseline yields undefined", () => {
  expect(simulate(allocator, { blocks: allocator.prepare([{ id: "n", kind: "turn", text: "x" }, { id: "t", kind: "tool", text: "y" }]) }, [])).toBeUndefined();
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
