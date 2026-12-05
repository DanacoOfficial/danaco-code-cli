// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cache/prompt-cache-ledger.test.ts
// Responsibility:   Testy księgi żądań cache: wyniki, atrybucja chybień, TTL, podsumowanie, ścieżki i wiersz statusu.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { resolveCacheKeys } from "@danaco-code-cli/engine/cache/keys.ts";
import { MAIN_LANE, createPromptCacheLedger, statusLine } from "@danaco-code-cli/engine/cache/prompt-cache-ledger.ts";
import type { RequestSample } from "@danaco-code-cli/engine/cache/prompt-cache-ledger.ts";

const keys = resolveCacheKeys({});
const sample = (at: number, input: number, read: number, creation: number, ttl: "5m" | "1h" = "5m"): RequestSample => ({ at, inputTokens: input, cacheReadTokens: read, cacheCreationTokens: creation, ttl });

test("prompt-cache-ledger: the first request is a cold start and a request without any cache tokens is uncached", () => {
  const ledger = createPromptCacheLedger(keys);
  expect(ledger.record(MAIN_LANE, sample(0, 100, 0, 0)).outcome).toBe("cold");
  expect(ledger.record(MAIN_LANE, sample(1, 100, 0, 0)).outcome).toBe("uncached");
  expect(ledger.record(MAIN_LANE, sample(2, 100, 0, 5000)).outcome).toBe("cold");
  expect(ledger.summary(MAIN_LANE, 3).coldStarts).toBe(2);
});

test("prompt-cache-ledger: a read covering at least 95 percent of the comparable total is a hit", () => {
  const ledger = createPromptCacheLedger(keys);
  ledger.record(MAIN_LANE, sample(0, 100, 0, 10000));
  expect(ledger.record(MAIN_LANE, sample(1, 100, 9900, 100)).outcome).toBe("hit");
  expect(ledger.summary(MAIN_LANE, 2).hits).toBe(1);
});

test("prompt-cache-ledger: a large uncovered drop is a miss with the pending attribution and counters", () => {
  const ledger = createPromptCacheLedger(keys);
  ledger.record(MAIN_LANE, sample(0, 100, 0, 10000));
  ledger.attribute(MAIN_LANE, { causes: ["tools_changed"], toolsAdded: 2 });
  const record = ledger.record(MAIN_LANE, sample(1000, 100, 1000, 9000));
  expect(record.outcome).toBe("miss");
  expect(record.attribution?.causes).toEqual(["tools_changed"]);
  const summary = ledger.summary(MAIN_LANE, 2000);
  expect(summary.misses).toBe(1);
  expect(summary.missRecacheTokens).toBe(9000);
  expect(summary.lastMissAt).toBe(1000);
  expect(summary.missCauses).toEqual({ tools_changed: 1 });
});

test("prompt-cache-ledger: a drop announced within the ttl window counts as an expected rebuild and the announcement is single use", () => {
  const ledger = createPromptCacheLedger(keys);
  ledger.record(MAIN_LANE, sample(0, 100, 0, 10000));
  ledger.expectDrop(MAIN_LANE, 1000);
  expect(ledger.estimateRecacheTokens(MAIN_LANE)).toBeNull();
  expect(ledger.record(MAIN_LANE, sample(2000, 100, 0, 10000)).outcome).toBe("expected");
  expect(ledger.record(MAIN_LANE, sample(3000, 100, 0, 10000)).outcome).toBe("miss");
  expect(ledger.summary(MAIN_LANE, 4000).expectedRebuilds).toBe(1);
});

test("prompt-cache-ledger: a drop announced after the ttl has elapsed is still a miss", () => {
  const ledger = createPromptCacheLedger(keys);
  ledger.record(MAIN_LANE, sample(0, 100, 0, 10000));
  ledger.expectDrop(MAIN_LANE, 1);
  expect(ledger.record(MAIN_LANE, sample(400000, 100, 0, 10000)).outcome).toBe("miss");
});

test("prompt-cache-ledger: the ttl of a request that wrote nothing is inherited from the previous entry", () => {
  const ledger = createPromptCacheLedger(keys);
  ledger.record(MAIN_LANE, sample(0, 100, 0, 10000, "1h"));
  expect(ledger.record(MAIN_LANE, sample(1, 100, 10000, 0, "5m")).ttl).toBe("1h");
  expect(ledger.nextTtl(MAIN_LANE, "5m")).toBe("1h");
});

test("prompt-cache-ledger: summary reports ratio, warmth, expiry and recache estimate and touch extends activity", () => {
  const ledger = createPromptCacheLedger(keys);
  ledger.record(MAIN_LANE, sample(0, 100, 0, 10000));
  ledger.touch(MAIN_LANE, 100000);
  const warm = ledger.summary(MAIN_LANE, 200000);
  expect(warm.warm).toBe(true);
  expect(warm.lastActivityAt).toBe(100000);
  expect(warm.expiresAt).toBe(400000);
  expect(warm.hitRatio).toBe(0);
  expect(ledger.summary(MAIN_LANE, 500000).warm).toBe(false);
  expect(ledger.estimateRecacheTokens(MAIN_LANE)).toBe(10100);
  expect(ledger.estimateRecacheTokens("other")).toBe(0);
});

test("prompt-cache-ledger: lanes are independent, bounded and clearable", () => {
  const small = createPromptCacheLedger(resolveCacheKeys({ DANACO_CODE_CLI_CACHE_LEDGER_LANE_ENTRIES: "2" }));
  for (let i = 0; i < 5; i++) small.record("a", sample(i, 10, 0, 0));
  small.record("b", sample(0, 10, 0, 0));
  expect(small.summary("a", 10).requests).toBe(5);
  expect(small.summary("b", 10).requests).toBe(1);
  small.clear("a");
  expect(small.summary("a", 10).requests).toBe(0);
  small.clear();
  expect(small.summary("b", 10).requests).toBe(0);
});

test("prompt-cache-ledger: the status line describes the lane for the operator in every state", () => {
  const ledger = createPromptCacheLedger(keys);
  expect(statusLine(MAIN_LANE, ledger.summary(MAIN_LANE, 0), 0, 0)).toContain("no prompt caching reported");
  ledger.record(MAIN_LANE, sample(0, 100, 0, 10000));
  ledger.record(MAIN_LANE, sample(1000, 100, 9900, 100));
  const warm = statusLine(MAIN_LANE, ledger.summary(MAIN_LANE, 2000), 2000, ledger.estimateRecacheTokens(MAIN_LANE));
  expect(warm).toContain("2 requests");
  expect(warm).toContain("no misses");
  expect(warm).toContain("warm (5m");
  ledger.attribute(MAIN_LANE, { causes: ["model_changed"] });
  ledger.record(MAIN_LANE, sample(3000, 100, 0, 10000));
  const cold = statusLine(MAIN_LANE, ledger.summary(MAIN_LANE, 900000), 900000, ledger.estimateRecacheTokens(MAIN_LANE));
  expect(cold).toContain("1 misses");
  expect(cold).toContain("model changed");
  expect(cold).toContain("cold - idle");
  expect(cold).toContain("re-caches ~10100 tokens");
});

test("prompt-cache-ledger: restored records keep their outcome and counters and the next request is judged against them", () => {
  const original = createPromptCacheLedger(keys);
  original.record(MAIN_LANE, sample(0, 100, 0, 10000));
  original.attribute(MAIN_LANE, { causes: ["tools_changed"], toolsRemoved: 1 });
  const records = [original.summary(MAIN_LANE, 0).lastRequest!, original.record(MAIN_LANE, sample(1000, 100, 0, 10000))];
  const restored = createPromptCacheLedger(keys);
  for (const record of records) restored.restore(MAIN_LANE, record);
  const summary = restored.summary(MAIN_LANE, 2000);
  expect(summary).toMatchObject({ requests: 2, coldStarts: 1, misses: 1, missRecacheTokens: 10000, lastMissAt: 1000, missCauses: { tools_changed: 1 } });
  expect(summary.lastMissAttribution?.toolsRemoved).toBe(1);
  expect(restored.record(MAIN_LANE, sample(2000, 100, 10000, 100)).outcome).toBe("hit");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
