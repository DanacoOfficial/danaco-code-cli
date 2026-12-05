// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/sdk/tests/usage.test.ts
// Responsibility:   Testy normalizacji i scalania liczników użycia cache.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { creationSplit, creationTotal, mergeUsageFrame, normalizeUsage } from "@danaco-code-cli/sdk/usage.ts";
import type { Usage } from "@danaco-code-cli/sdk/types.ts";

test("usage: the creation total falls back to the sum of buckets and buckets are clamped to the total", () => {
  const buckets: Usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: null, cache_creation: { ephemeral_5m_input_tokens: 300, ephemeral_1h_input_tokens: 200 } };
  expect(creationTotal(buckets)).toBe(500);
  const clamped: Usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 100, cache_creation: { ephemeral_5m_input_tokens: 90, ephemeral_1h_input_tokens: 150 } };
  expect(creationSplit(clamped)).toEqual({ fiveMinute: 0, oneHour: 100 });
  const noBuckets: Usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 400 };
  expect(creationSplit(noBuckets)).toEqual({ fiveMinute: 400, oneHour: 0 });
});

test("usage: normalization turns nulls into zeros and exposes both buckets", () => {
  const normalized = normalizeUsage({ input_tokens: 10, output_tokens: 2, cache_read_input_tokens: null, cache_creation_input_tokens: null });
  expect(normalized).toEqual({ inputTokens: 10, outputTokens: 2, cacheReadTokens: 0, cacheCreationTokens: 0, cacheCreation5m: 0, cacheCreation1h: 0, webSearchRequests: 0 });
});

test("usage: merging frames keeps the maximum per counter and per bucket while output takes the latest value", () => {
  let state: Usage = { input_tokens: 100, output_tokens: 0, cache_read_input_tokens: 50, cache_creation_input_tokens: 10 };
  state = mergeUsageFrame(state, { input_tokens: 90, cache_read_input_tokens: 60, output_tokens: 5, cache_creation: { ephemeral_5m_input_tokens: 10, ephemeral_1h_input_tokens: 0 } });
  state = mergeUsageFrame(state, { cache_creation: { ephemeral_5m_input_tokens: 5, ephemeral_1h_input_tokens: 20 }, output_tokens: 7 });
  expect(state.input_tokens).toBe(100);
  expect(state.cache_read_input_tokens).toBe(60);
  expect(state.cache_creation_input_tokens).toBe(25);
  expect(state.cache_creation).toEqual({ ephemeral_5m_input_tokens: 10, ephemeral_1h_input_tokens: 20 });
  expect(state.output_tokens).toBe(7);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
