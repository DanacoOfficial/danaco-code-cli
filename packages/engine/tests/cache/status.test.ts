// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cache/status.test.ts
// Responsibility:   Testy stanu cache odtwarzanego z dziennika na danych wzorcowych zdarzeń `usage.settled` i `cache.*` w kształcie kontraktu dziennika.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { createCostModel } from "@danaco-code-cli/engine/cache/cost-model.ts";
import { resolveCacheKeys } from "@danaco-code-cli/engine/cache/keys.ts";
import { MAIN_LANE, statusLine } from "@danaco-code-cli/engine/cache/prompt-cache-ledger.ts";
import { reduceCacheEvents } from "@danaco-code-cli/engine/cache/status.ts";
import { goldenJournal, journalEvent as event } from "./golden-journal.ts";

const keys = resolveCacheKeys({});
const cost = createCostModel({ read: keys.readMultiplier, write5m: keys.write5mMultiplier, write1h: keys.write1hMultiplier });

test("status: totals come from every usage.settled event and the summary from the last main-lane cache.settled", () => {
  const status = reduceCacheEvents(goldenJournal(), { planner: "prototype", cost, now: 6000 });
  expect(status.totals).toMatchObject({ requests: 2, inputTokens: 80, readTokens: 200, writeTokens: 5900, write1hTokens: 3000 });
  expect(status.totals.hitRatio).toBeCloseTo(200 / 6180);
  expect(status.totals.savedUnits).toBeCloseTo(cost.savingPerRead(200));
  expect(status.totals.spentUnits).toBeCloseTo(cost.writeCost(2900, "5m") + cost.writeCost(3000, "1h"));
  expect(status.summary?.requests).toBe(2);
  expect(status.summary?.misses).toBe(1);
  expect(status.last).toEqual({ requestId: "req-2", outcome: "miss", causes: ["system_prompt_changed"], tail: { reason: "none", unexcusedTokens: 0 } });
  expect(status.lastMissLabel).toBe("system prompt changed");
  expect(status.planned).toEqual({ querySource: "repl_main_thread", systemTtl: "1h", messagesTtl: "5m", reason: "subscriber" });
  expect(status.degraded).toEqual({ action: "retry:beta-rejected:prompt_caching_scope", state: "scopeRefused" });
  expect(status.coverage).toBe("counted");
  expect(status.recacheTokens).toBe(3140);
  expect(status.statusLine).toBe(statusLine(MAIN_LANE, status.summary!, 6000, 3140));
  expect(status.statusLine).toContain("likely cause: system prompt changed");
});

test("status: a compaction after the last request makes the rebuild expected and leaves no estimate", () => {
  const journal = [...goldenJournal(), event(9, "cache.compact", { mode: "fallback", reason: "no_text_response" })];
  const status = reduceCacheEvents(journal, { planner: "allocator", cost, now: 6000 });
  expect(status.recacheTokens).toBeNull();
  expect(status.compact).toEqual({ mode: "fallback", reason: "no_text_response" });
  expect(status.planner).toBe("allocator");
  expect(status.statusLine).not.toContain("re-caches");
});

test("status: without cache.settled events the status line is built from usage totals", () => {
  const journal = goldenJournal().filter((item) => item.type === "usage.settled");
  const status = reduceCacheEvents(journal, { planner: "prototype", cost, now: 6000 });
  expect(status.summary).toBeNull();
  expect(status.statusLine).toBe("Prompt cache (main): 2 requests · 3% of input tokens from cache · 200 read · 5900 written");
  expect(reduceCacheEvents([], { planner: "prototype", cost, now: 0 }).statusLine).toBe("Prompt cache (main): no requests yet");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
