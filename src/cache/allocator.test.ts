// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { expect, test } from "bun:test";
import { createAllocator, limitForPolicy } from "./allocator.ts";
import { createEstimator } from "./estimator.ts";
import { createForecast } from "./forecast.ts";
import { resolveCacheKeys } from "./keys.ts";
import type { BlockInput } from "./block.ts";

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

test("limit znacznikow zalezy od polityki", () => {
  expect(limitForPolicy("economical", 4)).toBe(2);
  expect(limitForPolicy("balanced", 4)).toBe(3);
  expect(limitForPolicy("aggressive", 4)).toBe(4);
});

test("plan jest deterministyczny, uporzadkowany i w limicie", () => {
  const allocator = createAllocator(keys, createEstimator(keys.charsPerToken, keys.forecastAlpha), forecastWithGap(60));
  const a = allocator.plan({ blocks: input });
  const b = allocator.plan({ blocks: input });
  expect(a.ok && b.ok).toBe(true);
  if (!a.ok || !b.ok) return;
  expect(a.value.prefixHash).toBe(b.value.prefixHash);
  expect(a.value.breakpoints.length).toBeLessThanOrEqual(3);
  expect(a.value.breakpoints.length).toBeGreaterThan(0);
  expect(a.value.totalTokens).toBeGreaterThan(0);
  expect(a.value.reasons.length).toBe(a.value.breakpoints.length);
});

test("przypiety blok dostaje znacznik", () => {
  const allocator = createAllocator(keys, createEstimator(keys.charsPerToken, keys.forecastAlpha), forecastWithGap(60));
  const plan = allocator.plan({ blocks: input, pins: ["new"] });
  expect(plan.ok).toBe(true);
  if (plan.ok) expect(plan.value.breakpoints.some((b) => b.blockId === "new")).toBe(true);
});

test("odstepy rzadsze niz 5 minut przesuwaja TTL ku 1h", () => {
  const allocator = createAllocator(keys, createEstimator(keys.charsPerToken, keys.forecastAlpha), forecastWithGap(900));
  const plan = allocator.plan({ blocks: input });
  expect(plan.ok).toBe(true);
  if (plan.ok) expect(plan.value.breakpoints.some((b) => b.ttl === "1h")).toBe(true);
});

test("zla kolejnosc segmentow zwraca blad", () => {
  const allocator = createAllocator(keys, createEstimator(keys.charsPerToken, keys.forecastAlpha), forecastWithGap(60));
  const plan = allocator.plan({ blocks: [{ id: "new", kind: "turn", text: "x", age: 0 }, { id: "tools", kind: "tool", text: "y" }] });
  expect(plan.ok).toBe(false);
  if (!plan.ok) expect(plan.error.code).toBe("cache.segment-order");
});
