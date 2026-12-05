// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/core/cost-ledger.test.ts
// Responsibility:   Testy księgi kosztów: rozliczanie żądań, wycena, budżet, czasy trwania i przywracanie z migawki.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { systemClock } from "@danaco-code-cli/shared/index.ts";
import { VirtualClock } from "@danaco-code-cli/engine/core/clock.ts";
import { AppendOnlyJournal } from "@danaco-code-cli/engine/core/journal.ts";
import { EventBus } from "@danaco-code-cli/engine/core/event-bus.ts";
import { SessionKernel } from "@danaco-code-cli/engine/core/session-kernel.ts";
import { resolveCoreConfig } from "@danaco-code-cli/engine/core/keys.ts";
import { MESSAGE_STOP, costLedgerStore, sessionDurationMs, sessionStartTime, toSnapshot, totalCostUsd } from "@danaco-code-cli/engine/core/cost-ledger.ts";
import type { CostState, CostView } from "@danaco-code-cli/engine/core/cost-ledger.ts";
import type { Usage } from "@danaco-code-cli/engine/core/pricing.ts";

const pricing = { inputPerM: 10, outputPerM: 50, cacheWrite5mPerM: 12.5, cacheWrite1hPerM: 20, cacheReadPerM: 1, webSearchPerRequest: 0.01 };

function kernel(env: Record<string, string> = {}, startAt = 10000): { k: SessionKernel; clock: VirtualClock } {
  const clock = new VirtualClock("virtual", systemClock, startAt);
  const bus = new EventBus(new AppendOnlyJournal(), clock, "block", 100);
  const k = new SessionKernel("session-test", bus, resolveCoreConfig(env));
  k.register(costLedgerStore);
  return { k, clock };
}

function usage(overrides: Partial<Usage> = {}): Usage {
  return { input_tokens: 1000, output_tokens: 100, cache_creation_input_tokens: null, cache_read_input_tokens: null, ...overrides };
}

function settle(k: SessionKernel, requestId: string, attempt: number, u: Usage, extra: Record<string, unknown> = {}): void {
  k.ingest({ sessionId: "session-test", type: MESSAGE_STOP, requestId, payload: { requestId, model: "m", modelCode: "o1", attempt, usage: u, ...extra } });
}

test("the ledger settles the last message_stop per request id and ignores stale attempts", () => {
  const { k } = kernel();
  k.dispatch("cost", { type: "cost.loadPricing", payload: { pricing: { m: pricing } }, actor: "system" });
  settle(k, "r1", 1, usage({ output_tokens: 100 }));
  settle(k, "r1", 2, usage({ output_tokens: 300 }));
  settle(k, "r1", 1, usage({ output_tokens: 999 }));
  settle(k, "r2", 1, usage({ output_tokens: 100 }));
  const view = k.view<CostView>("cost");
  expect(view.requests).toBe(2);
  expect(view.totalUsd).toBeCloseTo((1000 * 10 + 300 * 50) * 1e-6 + (1000 * 10 + 100 * 50) * 1e-6, 9);
  expect(view.perModel[0]?.outputTokens).toBe(400);
  expect(view.perModel[0]?.requests).toBe(2);
  expect(view.level).toBe("ok");
  expect(view.budgetRatio).toBeNull();
});

test("per-model usage accumulates thinking tokens, cache windows and web searches", () => {
  const { k } = kernel();
  k.dispatch("cost", { type: "cost.loadPricing", payload: { pricing: { m: pricing } }, actor: "system" });
  settle(k, "r1", 1, usage({ cache_read_input_tokens: 500, cache_creation_input_tokens: 300, cache_creation: { ephemeral_5m_input_tokens: 200, ephemeral_1h_input_tokens: 100 }, output_tokens_details: { thinking_tokens: 40 }, server_tool_use: { web_search_requests: 2 } }), { contextWindow: 200000, maxOutputTokens: 32000 });
  const model = k.view<CostView>("cost").perModel[0];
  expect(model?.thinkingTokens).toBe(40);
  expect(model?.cacheReadInputTokens).toBe(500);
  expect(model?.cacheCreationEphemeral5mInputTokens).toBe(200);
  expect(model?.cacheCreationEphemeral1hInputTokens).toBe(100);
  expect(model?.webSearchRequests).toBe(2);
  expect(model?.contextWindow).toBe(200000);
  expect(model?.maxOutputTokens).toBe(32000);
  expect(model?.costBasis).toBe("list");
  expect(model?.canonicalModel).toBe("m");
  expect(model?.provider).toBe("firstParty");
  expect(k.view<CostView>("cost").cacheReadShare).toBeCloseTo(500 / 1800, 9);
});

test("an unknown model is billed at the default rate and flagged, and the flag stays set after pricing is loaded", () => {
  const { k } = kernel();
  settle(k, "r1", 1, usage());
  const before = k.view<CostView>("cost");
  expect(before.unpricedModels).toEqual(["m"]);
  expect(before.totalUsd).toBeCloseTo((1000 * 5 + 100 * 25) * 1e-6, 9);
  expect(before.perModel[0]?.costBasis).toBe("unknown");
  expect(k.state<CostState>("cost").hasUnknownModelCost).toBe(true);
  expect(k.health().level).toBe("degraded");
  k.dispatch("cost", { type: "cost.loadPricing", payload: { pricing: { m: pricing } }, actor: "operator" });
  const view = k.view<CostView>("cost");
  expect(view.unpricedModels).toEqual([]);
  expect(view.totalUsd).toBeCloseTo(0.015, 9);
  expect(k.state<CostState>("cost").hasUnknownModelCost).toBe(true);
  expect(k.health().level).toBe("ok");
});

test("an unknown model is billed with the pricing of the configured default model when one is set", () => {
  const { k } = kernel();
  k.dispatch("cost", { type: "cost.loadPricing", payload: { pricing: { base: pricing }, defaultModel: "base" }, actor: "system" });
  settle(k, "r1", 1, usage());
  expect(k.view<CostView>("cost").totalUsd).toBeCloseTo(0.015, 9);
  expect(k.view<CostView>("cost").perModel[0]?.costBasis).toBe("unknown");
});

test("organization pricing with a multiplier overrides catalog pricing for all entries", () => {
  const { k } = kernel();
  k.dispatch("cost", { type: "cost.loadPricing", payload: { pricing: { m: pricing } }, actor: "system" });
  settle(k, "r1", 1, usage({ input_tokens: 1_000_000, output_tokens: 0 }));
  k.dispatch("cost", { type: "cost.setOrgPricing", payload: { org: { multiplier: 3, exact: new Map(), builtin: new Map() } }, actor: "operator" });
  expect(k.view<CostView>("cost").totalUsd).toBeCloseTo(30, 9);
  expect(k.view<CostView>("cost").perModel[0]?.costBasis).toBe("managed");
  k.dispatch("cost", { type: "cost.setOrgPricing", payload: { org: undefined }, actor: "operator" });
  expect(k.view<CostView>("cost").totalUsd).toBeCloseTo(10, 9);
});

test("budget is unlimited by default and the operator can set warn and over levels", () => {
  const { k } = kernel();
  k.dispatch("cost", { type: "cost.loadPricing", payload: { pricing: { m: pricing } }, actor: "system" });
  settle(k, "r1", 1, usage());
  expect(k.view<CostView>("cost").budgetUsd).toBe(0);
  expect(k.dispatch("cost", { type: "cost.setBudget", payload: { budgetUsd: -1 }, actor: "operator" }).ok).toBe(false);
  expect(k.dispatch("cost", { type: "cost.setBudget", payload: { budgetUsd: 1, warnRatio: 1.5 }, actor: "operator" }).ok).toBe(false);
  k.dispatch("cost", { type: "cost.setBudget", payload: { budgetUsd: 0.02, warnRatio: 0.5 }, actor: "operator" });
  expect(k.view<CostView>("cost").level).toBe("warn");
  k.dispatch("cost", { type: "cost.setBudget", payload: { budgetUsd: 0.01 }, actor: "operator" });
  expect(k.view<CostView>("cost").level).toBe("over");
});

test("durations, lines, safety stops and side query cost are tracked separately from model cost", () => {
  const { k } = kernel();
  settle(k, "r1", 1, usage(), { apiDurationMs: 1200, apiDurationWithoutRetriesMs: 800 });
  settle(k, "r1", 2, usage(), { apiDurationMs: 1500, apiDurationWithoutRetriesMs: 900 });
  k.dispatch("cost", { type: "cost.recordToolDuration", payload: { ms: 250 }, actor: "system" });
  k.dispatch("cost", { type: "cost.recordLinesChanged", payload: { added: 12, removed: 3 }, actor: "system" });
  k.dispatch("cost", { type: "cost.recordSafetyStop", payload: null, actor: "system" });
  k.dispatch("cost", { type: "cost.recordSideQuery", payload: { usd: 0.004 }, actor: "system" });
  expect(k.dispatch("cost", { type: "cost.recordSideQuery", payload: { usd: Number.NaN }, actor: "system" }).ok).toBe(false);
  expect(k.dispatch("cost", { type: "cost.recordToolDuration", payload: { ms: -1 }, actor: "system" }).ok).toBe(false);
  expect(k.dispatch("cost", { type: "cost.recordLinesChanged", payload: { added: Number.NaN, removed: 0 }, actor: "system" }).ok).toBe(false);
  expect(k.dispatch("cost", { type: "cost.recordLinesChanged", payload: { added: 1, removed: Number.POSITIVE_INFINITY }, actor: "system" }).ok).toBe(false);
  const view = k.view<CostView>("cost");
  expect(view.durations.apiMs).toBe(1500);
  expect(view.durations.apiWithoutRetriesMs).toBe(900);
  expect(view.durations.toolMs).toBe(250);
  expect(view.lines).toEqual({ added: 12, removed: 3 });
  expect(view.safetyStops).toBe(1);
  expect(view.sideQueryUsd).toBeCloseTo(0.004, 9);
});

test("usage since the last result is tracked only after it is armed and taking it resets the window", () => {
  const { k } = kernel();
  settle(k, "r1", 1, usage());
  expect(k.state<CostState>("cost").sinceLastResult).toBeUndefined();
  k.dispatch("cost", { type: "cost.trackSinceResult", payload: null, actor: "system" });
  settle(k, "r2", 1, usage({ output_tokens: 7 }));
  expect(k.state<CostState>("cost").sinceLastResult?.m?.outputTokens).toBe(7);
  k.dispatch("cost", { type: "cost.takeSinceResult", payload: null, actor: "system" });
  expect(k.state<CostState>("cost").sinceLastResult).toEqual({});
});

test("the session clock starts at the first event, can be anchored to an earlier logical start and restarted", () => {
  const { k, clock } = kernel({}, 50000);
  settle(k, "r1", 1, usage());
  expect(k.state<CostState>("cost").startedAt).toBe(50000);
  clock.advance(4000);
  expect(sessionDurationMs(k.state<CostState>("cost"), clock.now())).toBe(4000);
  k.dispatch("cost", { type: "cost.anchorLogicalStart", payload: { logicalStartAt: 40000 }, actor: "system" });
  expect(sessionStartTime(k.state<CostState>("cost"))).toBe(40000);
  k.dispatch("cost", { type: "cost.anchorLogicalStart", payload: { logicalStartAt: 99999 }, actor: "system" });
  expect(sessionStartTime(k.state<CostState>("cost"))).toBe(50000);
  k.dispatch("cost", { type: "cost.restartClock", payload: null, actor: "system" });
  expect(k.state<CostState>("cost").startedAt).toBe(54000);
  expect(k.state<CostState>("cost").logicalStartAt).toBeUndefined();
});

test("restoring a snapshot keeps the restored cost and tokens as a baseline separate from new entries", () => {
  const first = kernel();
  first.k.dispatch("cost", { type: "cost.loadPricing", payload: { pricing: { m: pricing } }, actor: "system" });
  settle(first.k, "r1", 1, usage(), { apiDurationMs: 100 });
  first.k.dispatch("cost", { type: "cost.recordLinesChanged", payload: { added: 5, removed: 1 }, actor: "system" });
  const snapshot = toSnapshot(first.k.state<CostState>("cost"), first.clock.now());
  expect(snapshot.totalCostUSD).toBeCloseTo(0.015, 9);
  expect(snapshot.modelUsage.m?.inputTokens).toBe(1000);
  const second = kernel({}, 90000);
  second.k.dispatch("cost", { type: "cost.loadPricing", payload: { pricing: { m: pricing } }, actor: "system" });
  second.k.dispatch("cost", { type: "cost.restore", payload: { snapshot, sessionId: "session-next", lastDurationMs: 30000 }, actor: "system" });
  const state = second.k.state<CostState>("cost");
  expect(state.ownerSessionId).toBe("session-next");
  expect(state.restoredCostUSD).toBeCloseTo(0.015, 9);
  expect(state.restoredTokens.inputTokens).toBe(1000);
  expect(state.startedAt).toBe(60000);
  expect(state.totalLinesAdded).toBe(5);
  settle(second.k, "r9", 1, usage());
  const view = second.k.view<CostView>("cost");
  expect(view.totalUsd).toBeCloseTo(0.03, 9);
  expect(view.restoredUsd).toBeCloseTo(0.015, 9);
  expect(view.totals.inputTokens).toBe(2000);
  expect(totalCostUsd(state)).toBeCloseTo(0.015, 9);
});

test("restore rejects snapshots that break the schema ceilings or carry control characters in model keys", () => {
  const { k } = kernel();
  const base = toSnapshot(k.state<CostState>("cost"), 0);
  expect(k.dispatch("cost", { type: "cost.restore", payload: { snapshot: { ...base, totalCostUSD: 1e10 }, sessionId: "s" }, actor: "system" }).ok).toBe(false);
  expect(k.dispatch("cost", { type: "cost.restore", payload: { snapshot: { ...base, modelUsage: { "bad\u0007": { ...base.modelUsage.m!, model: "bad\u0007" } as never } }, sessionId: "s" }, actor: "system" }).ok).toBe(false);
  expect(k.dispatch("cost", { type: "cost.loadPricing", payload: { pricing: { "x\u0000": pricing } }, actor: "operator" }).ok).toBe(false);
});

test("scoping, resetting and owner tracking follow the session identity", () => {
  const { k } = kernel();
  expect(k.dispatch("cost", { type: "cost.scopeTo", payload: { sessionId: "" }, actor: "system" }).ok).toBe(false);
  k.dispatch("cost", { type: "cost.scopeTo", payload: { sessionId: "session-a" }, actor: "system" });
  expect(k.state<CostState>("cost").ownerSessionId).toBe("session-a");
  k.dispatch("cost", { type: "cost.loadPricing", payload: { pricing: { m: pricing } }, actor: "system" });
  settle(k, "r1", 1, usage());
  k.dispatch("cost", { type: "cost.setBudget", payload: { budgetUsd: 5 }, actor: "operator" });
  k.dispatch("cost", { type: "cost.reset", payload: { sessionId: "session-b" }, actor: "operator" });
  const state = k.state<CostState>("cost");
  expect(state.ownerSessionId).toBe("session-b");
  expect(Object.keys(state.entries)).toEqual([]);
  expect(state.budgetUsd).toBe(5);
  expect(state.pricing.m).toBeDefined();
  expect(costLedgerStore.restore(costLedgerStore.snapshot(state))).toEqual(state);
  expect(costLedgerStore.invariants(state).ok).toBe(true);
});

test("a restore keeps per-model usage from the snapshot, merges new usage into it and leaves safety stops untouched", () => {
  const first = kernel();
  first.k.dispatch("cost", { type: "cost.loadPricing", payload: { pricing: { m: pricing } }, actor: "system" });
  settle(first.k, "r1", 1, usage());
  const snapshot = toSnapshot(first.k.state<CostState>("cost"), first.clock.now());
  const second = kernel({}, 90000);
  second.k.dispatch("cost", { type: "cost.loadPricing", payload: { pricing: { m: pricing } }, actor: "system" });
  second.k.dispatch("cost", { type: "cost.recordSafetyStop", payload: null, actor: "system" });
  second.k.dispatch("cost", { type: "cost.restore", payload: { snapshot: { ...snapshot, safetyStops: 9, startTime: 80000 }, sessionId: "s2", lastDurationMs: 5000 }, actor: "system" });
  const state = second.k.state<CostState>("cost");
  expect(state.safetyStops).toBe(1);
  expect(state.startedAt).toBe(85000);
  expect(state.logicalStartAt).toBe(80000);
  expect(second.k.view<CostView>("cost").perModel[0]?.inputTokens).toBe(1000);
  settle(second.k, "r2", 1, usage());
  const merged = second.k.view<CostView>("cost").perModel[0];
  expect(merged?.inputTokens).toBe(2000);
  expect(merged?.costUSD).toBeCloseTo(0.03, 9);
  expect(toSnapshot(second.k.state<CostState>("cost"), 0).modelUsage.m?.inputTokens).toBe(2000);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
