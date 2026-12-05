// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cache/allocator.test.ts
// Responsibility:   Testy allokatora znaczników: limit zależny od polityki, plan deterministyczny, przypięcia, TTL i blok chroniony.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { createAllocator, limitForPolicy } from "@danaco-code-cli/engine/cache/allocator.ts";
import { createEstimator } from "@danaco-code-cli/engine/cache/estimator.ts";
import { createForecast } from "@danaco-code-cli/engine/cache/forecast.ts";
import { resolveCacheKeys } from "@danaco-code-cli/engine/cache/keys.ts";
import type { BlockInput } from "@danaco-code-cli/engine/cache/block.ts";

const keys = resolveCacheKeys({});

function forecastWithGap(seconds: number) {
  const forecast = createForecast(0.5);
  forecast.observe(0);
  forecast.observe(seconds * 1000);
  return forecast;
}

const input: BlockInput[] = [
  { id: "tools", kind: "tool", text: "t".repeat(20000) },
  { id: "system", kind: "system", text: "s".repeat(8000) },
  { id: "project", kind: "context", text: "p".repeat(12000) },
  { id: "old", kind: "turn", text: "o".repeat(3000), age: 5 },
  { id: "new", kind: "turn", text: "n".repeat(800), age: 0 },
];

test("allocator: marker limit depends on policy", () => {
  expect(limitForPolicy("economical", 4)).toBe(2);
  expect(limitForPolicy("balanced", 4)).toBe(3);
  expect(limitForPolicy("aggressive", 4)).toBe(4);
});

test("allocator: plan is deterministic, ordered and within the limit", () => {
  const allocator = createAllocator(keys, createEstimator(keys.charsPerToken, keys.forecastAlpha), forecastWithGap(60));
  const a = allocator.plan({ blocks: allocator.prepare(input) });
  const b = allocator.plan({ blocks: allocator.prepare(input) });
  expect(a.ok && b.ok).toBe(true);
  if (!a.ok || !b.ok) return;
  expect(a.value.prefixHash).toBe(b.value.prefixHash);
  expect(a.value.breakpoints.length).toBeLessThanOrEqual(3);
  expect(a.value.breakpoints.length).toBeGreaterThan(0);
  expect(a.value.totalTokens).toBeGreaterThan(0);
  expect(a.value.reasons.length).toBe(a.value.breakpoints.length);
});

test("allocator: a pinned block receives a marker", () => {
  const allocator = createAllocator(keys, createEstimator(keys.charsPerToken, keys.forecastAlpha), forecastWithGap(60));
  const plan = allocator.plan({ blocks: allocator.prepare(input), pins: ["new"] });
  expect(plan.ok).toBe(true);
  if (plan.ok) expect(plan.value.breakpoints.some((b) => b.blockId === "new")).toBe(true);
});

test("allocator: gaps longer than five minutes shift TTL toward 1h", () => {
  const allocator = createAllocator(keys, createEstimator(keys.charsPerToken, keys.forecastAlpha), forecastWithGap(900));
  const plan = allocator.plan({ blocks: allocator.prepare(input) });
  expect(plan.ok).toBe(true);
  if (plan.ok) expect(plan.value.breakpoints.some((b) => b.ttl === "1h")).toBe(true);
});

test("allocator: wrong segment order returns an error", () => {
  const allocator = createAllocator(keys, createEstimator(keys.charsPerToken, keys.forecastAlpha), forecastWithGap(60));
  const plan = allocator.plan({ blocks: allocator.prepare([{ id: "new", kind: "turn", text: "x", age: 0 }, { id: "tools", kind: "tool", text: "y" }]) });
  expect(plan.ok).toBe(false);
  if (!plan.ok) expect(plan.error.code).toBe("cache.segment-order");
});

test("allocator: no marker or pin is ever placed on the protected leading block", () => {
  const allocator = createAllocator(keys, createEstimator(keys.charsPerToken, keys.forecastAlpha), forecastWithGap(60));
  const result = allocator.plan({ blocks: allocator.prepare(input), pins: ["tools"] });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(keys.protectLeadingBlocks).toBe(1);
  expect(result.value.breakpoints.every((b) => b.index >= keys.protectLeadingBlocks)).toBe(true);
});

test("allocator: the number of protected leading blocks comes from configuration", () => {
  const wide = resolveCacheKeys({ DANACO_CODE_CLI_CACHE_PROTECT_LEADING_BLOCKS: "2" });
  const allocator = createAllocator(wide, createEstimator(wide.charsPerToken, wide.forecastAlpha), forecastWithGap(60));
  const result = allocator.plan({ blocks: allocator.prepare(input) });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(wide.protectLeadingBlocks).toBe(2);
  expect(result.value.breakpoints.every((b) => b.index >= 2)).toBe(true);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
