// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy symulacji scenariuszy względem planu bazowego.

import { expect, test } from "bun:test";
import { createAllocator } from "../../src/cache/allocator.ts";
import { createEstimator } from "../../src/cache/estimator.ts";
import { createForecast } from "../../src/cache/forecast.ts";
import { resolveCacheKeys } from "../../src/cache/keys.ts";
import { simulate } from "../../src/cache/simulation.ts";

const keys = resolveCacheKeys({});
const forecast = createForecast(0.5);
forecast.observe(0);
forecast.observe(60000);
const allocator = createAllocator(keys, createEstimator(keys.charsPerToken, keys.forecastAlpha), forecast);
const input = {
  blocks: [
    { id: "tools", kind: "tool" as const, text: "t".repeat(20000) },
    { id: "system", kind: "system" as const, text: "s".repeat(8000) },
    { id: "project", kind: "context" as const, text: "p".repeat(12000) },
    { id: "new", kind: "turn" as const, text: "n".repeat(800), age: 0 },
  ],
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

test("simulation: invalid baseline yields undefined", () => {
  expect(simulate(allocator, { blocks: [{ id: "n", kind: "turn", text: "x" }, { id: "t", kind: "tool", text: "y" }] }, [])).toBeUndefined();
});
