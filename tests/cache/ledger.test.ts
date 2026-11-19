// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy księgi oszczędności cache.

import { expect, test } from "bun:test";
import { createCostModel } from "../../src/cache/cost-model.ts";
import { createLedger } from "../../src/cache/ledger.ts";
import type { CachePlan } from "../../src/cache/allocator.ts";
import type { Usage } from "../../src/sdk/types.ts";

const cost = createCostModel({ read: 0.1, write5m: 1.25, write1h: 2 });
const plan: CachePlan = { breakpoints: [{ index: 1, blockId: "b", ttl: "5m" }], prefixHash: "p1", totalTokens: 1000, expectedGain: 0, reasons: [] };

function usage(read: number, w5: number, w1: number): Usage {
  return { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: w5 + w1, cache_read_input_tokens: read, cache_creation: { ephemeral_5m_input_tokens: w5, ephemeral_1h_input_tokens: w1 } };
}

test("ledger: records saved and spent units per entry", () => {
  const ledger = createLedger(cost, 100);
  const entry = ledger.record({ sessionId: "s1", agentId: "a1" }, plan, usage(1000, 200, 100), 1);
  expect(entry.savedUnits).toBe(900);
  expect(entry.spentUnits).toBe(250 + 200);
});

test("ledger: totals filter by session and agent and compute hit rate", () => {
  const ledger = createLedger(cost, 100);
  ledger.record({ sessionId: "s1", agentId: "a1" }, plan, usage(0, 500, 0), 1);
  ledger.record({ sessionId: "s1", agentId: "a1" }, plan, usage(500, 0, 0), 2);
  ledger.record({ sessionId: "s2" }, plan, usage(100, 0, 0), 3);
  expect(ledger.totals({ sessionId: "s1" }).entries).toBe(2);
  expect(ledger.totals({ sessionId: "s1" }).hitRate).toBe(0.5);
  expect(ledger.totals().readTokens).toBe(600);
  expect(ledger.stabilityOf("p1")).toBeCloseTo(2 / 3);
});

test("ledger: retention drops the oldest entries", () => {
  const ledger = createLedger(cost, 2);
  for (let i = 0; i < 5; i++) ledger.record({ sessionId: "s" }, plan, usage(1, 0, 0), i);
  expect(ledger.entries().length).toBe(2);
  expect(ledger.entries()[0]?.at).toBe(3);
});
