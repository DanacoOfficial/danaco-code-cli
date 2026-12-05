// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/core/pricing.test.ts
// Responsibility:   Testy wyceny zużycia: składniki kosztu, podział zapisu pamięci podręcznej, warstwy, cenniki organizacji oraz kolejność rozwiązywania ceny modelu.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { DEFAULT_PRICING, cacheWriteSplit, compileOrgPricing, estimateCacheWriteUsd, estimateCost, priceUsage, pricingFor, resolveCost, tierFor } from "@danaco-code-cli/engine/core/pricing.ts";
import type { ModelPricing, Usage } from "@danaco-code-cli/engine/core/pricing.ts";

const opus: ModelPricing = { inputPerM: 10, outputPerM: 50, cacheWrite5mPerM: 12.5, cacheWrite1hPerM: 20, cacheReadPerM: 1, webSearchPerRequest: 0.01 };

function usage(overrides: Partial<Usage> = {}): Usage {
  return { input_tokens: 1000, output_tokens: 100, cache_creation_input_tokens: null, cache_read_input_tokens: null, ...overrides };
}

test("every usage component is priced per million tokens and summed into the total", () => {
  const cost = priceUsage(opus, usage({ cache_read_input_tokens: 2000, cache_creation_input_tokens: 500, cache_creation: { ephemeral_5m_input_tokens: 400, ephemeral_1h_input_tokens: 100 } }), "catalog");
  expect(cost.inputUsd).toBeCloseTo(0.01, 9);
  expect(cost.outputUsd).toBeCloseTo(0.005, 9);
  expect(cost.cacheReadUsd).toBeCloseTo(0.002, 9);
  expect(cost.cacheWrite5mUsd).toBeCloseTo(0.005, 9);
  expect(cost.cacheWrite1hUsd).toBeCloseTo(0.002, 9);
  expect(cost.totalUsd).toBeCloseTo(0.024, 9);
  expect(cost.basis).toBe("catalog");
});

test("cache write tokens are split into 5m and 1h windows and clamped to the reported total", () => {
  expect(cacheWriteSplit(usage({ cache_creation_input_tokens: 500, cache_creation: { ephemeral_5m_input_tokens: 900, ephemeral_1h_input_tokens: 100 } }))).toEqual({ fiveMinute: 400, oneHour: 100 });
  expect(cacheWriteSplit(usage({ cache_creation_input_tokens: 300 }))).toEqual({ fiveMinute: 300, oneHour: 0 });
  expect(cacheWriteSplit(usage({ cache_creation_input_tokens: 50, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 500 } }))).toEqual({ fiveMinute: 0, oneHour: 50 });
});

test("a cache write reported only in the TTL buckets is priced as the sum of the buckets", () => {
  const bucketsOnly = usage({ input_tokens: 0, output_tokens: 0, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 500 } });
  expect(cacheWriteSplit(bucketsOnly)).toEqual({ fiveMinute: 0, oneHour: 500 });
  expect(priceUsage(opus, bucketsOnly, "catalog").cacheWrite1hUsd).toBeCloseTo(0.01, 9);
});

test("cache writes without a 1h rate are all billed at the 5m rate even when 1h tokens are reported", () => {
  const { cacheWrite1hPerM: _ignored, ...no1h } = opus;
  const cost = priceUsage(no1h, usage({ input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 1000, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 1000 } }), "catalog");
  expect(cost.cacheWrite1hUsd).toBe(0);
  expect(cost.cacheWrite5mUsd).toBeCloseTo(0.0125, 9);
});

test("the long-prompt tier applies only when prompt tokens exceed the threshold", () => {
  const tiered: ModelPricing = { ...opus, longPrompt: { ...opus, inputPerM: 20, outputPerM: 100, abovePromptTokens: 200000 } };
  expect(tierFor(tiered, usage({ input_tokens: 150000, cache_read_input_tokens: 50000 })).inputPerM).toBe(10);
  expect(tierFor(tiered, usage({ input_tokens: 150000, cache_read_input_tokens: 50001 })).inputPerM).toBe(20);
});

test("the us inference geo multiplies token cost but not web search cost", () => {
  const base = priceUsage(opus, usage({ server_tool_use: { web_search_requests: 3 } }), "catalog");
  const us = priceUsage(opus, usage({ server_tool_use: { web_search_requests: 3 }, inference_geo: "us" }), "catalog");
  expect(base.webSearchUsd).toBeCloseTo(0.03, 9);
  expect(us.geoMultiplier).toBe(1.1);
  expect(us.totalUsd).toBeCloseTo((0.01 + 0.005) * 1.1 + 0.03, 9);
});

test("organization pricing wins over the catalog and applies its multiplier to catalog rows", () => {
  const org = compileOrgPricing({ multiplier: 2, overrides: { "my-alias": { input: 1, output: 2, cacheRead: 0.1, cacheWrite: 0.5 } } }, (model) => (model === "my-alias" ? "claude-opus-4-8" : undefined));
  expect(org?.builtin.get("claude-opus-4-8")?.inputPerM).toBe(1);
  const resolver = { catalog: (model: string) => (model === "claude-opus-4-8" ? opus : undefined), canonical: (model: string) => (model === "my-alias" ? "claude-opus-4-8" : undefined), org };
  const configured = resolveCost(resolver, "claude-opus-4-8", usage({ input_tokens: 1_000_000, output_tokens: 0, inference_geo: "us" }));
  expect(configured.basis).toBe("configured");
  expect(configured.totalUsd).toBeCloseTo(2, 9);
  expect(configured.geoMultiplier).toBe(1);
  const other = resolveCost({ ...resolver, org: { multiplier: 2, exact: new Map(), builtin: new Map() } }, "claude-opus-4-8", usage({ input_tokens: 1_000_000, output_tokens: 0 }));
  expect(other.basis).toBe("configured");
  expect(other.totalUsd).toBeCloseTo(20, 9);
});

test("unknown models are always priced, first at the default model rate and otherwise at the default pricing, and flagged", () => {
  const resolver = { catalog: (model: string) => (model === "claude-opus-4-8" ? opus : undefined), canonical: () => undefined };
  const fallback = resolveCost(resolver, "mystery", usage({ input_tokens: 1_000_000, output_tokens: 0 }));
  expect(fallback.unknownModel).toBe(true);
  expect(fallback.basis).toBe("default");
  expect(fallback.totalUsd).toBeCloseTo(DEFAULT_PRICING.inputPerM, 9);
  const viaDefaultModel = resolveCost({ ...resolver, defaultModel: "claude-opus-4-8" }, "mystery", usage({ input_tokens: 1_000_000, output_tokens: 0 }));
  expect(viaDefaultModel.unknownModel).toBe(true);
  expect(viaDefaultModel.totalUsd).toBeCloseTo(10, 9);
  expect(resolveCost(resolver, "claude-opus-4-8", usage()).unknownModel).toBe(false);
});

test("price lookup follows the fixed order: flag override, extra costs for aliases, fast tiers, catalog, extra costs", () => {
  const flag = { ...opus, inputPerM: 1 };
  const extra = { ...opus, inputPerM: 2 };
  const fast = { ...opus, inputPerM: 3 };
  const base = { catalog: (m: string) => (m === "claude-opus-4-8" ? opus : undefined), canonical: (m: string) => (m === "o1" ? "claude-opus-4-8" : undefined) };
  expect(pricingFor({ ...base, flagOverride: () => flag }, "o1").pricing.inputPerM).toBe(1);
  expect(pricingFor({ ...base, flagOverride: () => flag, fastMode: true, fastPricing: () => fast }, "o1").pricing.inputPerM).toBe(3);
  expect(pricingFor({ ...base, additionalCosts: (m: string) => (m === "o1" ? extra : undefined) }, "o1").pricing.inputPerM).toBe(2);
  expect(pricingFor({ ...base, additionalCosts: (m: string) => (m === "o1" ? extra : undefined) }, "claude-opus-4-8").pricing.inputPerM).toBe(10);
  expect(pricingFor({ catalog: () => undefined, canonical: () => undefined, additionalCosts: () => extra }, "custom").pricing.inputPerM).toBe(2);
});

test("the estimate path uses catalog or default pricing without flagging unknown models", () => {
  const resolver = { catalog: () => undefined, canonical: () => undefined };
  const estimate = estimateCost(resolver, "mystery", usage({ input_tokens: 1_000_000, output_tokens: 0 }));
  expect(estimate.unknownModel).toBe(false);
  expect(estimate.basis).toBe("default");
});

test("the cache write estimate for a ttl choice is rounded to four decimals", () => {
  const resolver = { catalog: () => opus, canonical: () => undefined };
  expect(estimateCacheWriteUsd(resolver, "claude-opus-4-8", 100000, "5m")).toBe(1.25);
  expect(estimateCacheWriteUsd(resolver, "claude-opus-4-8", 100000, "1h")).toBe(2);
  expect(estimateCacheWriteUsd(resolver, "claude-opus-4-8", 33, "5m")).toBe(0.0004);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
