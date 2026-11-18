// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { expect, test } from "bun:test";
import { systemClock } from "../../src/shared/index.ts";
import { VirtualClock } from "../../src/core/clock.ts";
import { AppendOnlyJournal } from "../../src/core/journal.ts";
import { EventBus } from "../../src/core/event-bus.ts";
import { SessionKernel } from "../../src/core/session-kernel.ts";
import { resolveCoreConfig } from "../../src/core/keys.ts";
import { computeCost, costLedgerStore, MESSAGE_STOP } from "../../src/core/cost-ledger.ts";
import type { CostView, Usage } from "../../src/core/cost-ledger.ts";

const pricing = { inputPerM: 10, outputPerM: 50, cacheReadPerM: 1, cacheWrite5mPerM: 12.5, cacheWrite1hPerM: 20 };

function kernel(env: Record<string, string> = {}): SessionKernel {
  const bus = new EventBus(new AppendOnlyJournal(), new VirtualClock("virtual", systemClock), "block", 100);
  const k = new SessionKernel("session-test", bus, resolveCoreConfig(env));
  k.register(costLedgerStore);
  return k;
}

function usage(overrides: Partial<Usage> = {}): Usage {
  return { input_tokens: 1000, output_tokens: 100, cache_creation_input_tokens: null, cache_read_input_tokens: null, ...overrides };
}

test("computeCost prices every usage component per million tokens", () => {
  const cost = computeCost(
    usage({ cache_read_input_tokens: 2000, cache_creation: { ephemeral_5m_input_tokens: 400, ephemeral_1h_input_tokens: 100 } }),
    pricing,
  );
  expect(cost.inputUsd).toBeCloseTo(0.01, 9);
  expect(cost.outputUsd).toBeCloseTo(0.005, 9);
  expect(cost.cacheReadUsd).toBeCloseTo(0.002, 9);
  expect(cost.cacheWrite5mUsd).toBeCloseTo(0.005, 9);
  expect(cost.cacheWrite1hUsd).toBeCloseTo(0.002, 9);
  expect(cost.totalUsd).toBeCloseTo(0.024, 9);
  expect(computeCost(usage(), undefined).priced).toBe(false);
});

test("the ledger settles the last message_stop per request id and ignores stale attempts", () => {
  const k = kernel();
  k.dispatch("cost", { type: "cost.loadPricing", payload: { pricing: { m: pricing } }, actor: "system" });
  const settle = (requestId: string, attempt: number, output: number): void => {
    k.ingest({ sessionId: "session-test", type: MESSAGE_STOP, requestId, payload: { requestId, model: "m", modelCode: "o1", attempt, usage: usage({ output_tokens: output }) } });
  };
  settle("r1", 1, 100);
  settle("r1", 2, 300);
  settle("r1", 1, 999);
  settle("r2", 1, 100);
  const view = k.view<CostView>("cost");
  expect(view.requests).toBe(2);
  expect(view.totalUsd).toBeCloseTo((1000 * 10 + 300 * 50) * 1e-6 + (1000 * 10 + 100 * 50) * 1e-6, 9);
  expect(view.perModel[0]?.outputTokens).toBe(400);
  expect(view.level).toBe("ok");
  expect(view.budgetRatio).toBeNull();
});

test("pricing loaded later reprices earlier entries and clears the unpriced list", () => {
  const k = kernel();
  k.ingest({ sessionId: "session-test", type: MESSAGE_STOP, payload: { requestId: "r1", model: "late", modelCode: "s1", attempt: 1, usage: usage() } });
  expect(k.view<CostView>("cost").unpricedModels).toEqual(["late"]);
  expect(k.health().level).toBe("degraded");
  k.dispatch("cost", { type: "cost.loadPricing", payload: { pricing: { late: pricing } }, actor: "operator" });
  const view = k.view<CostView>("cost");
  expect(view.unpricedModels).toEqual([]);
  expect(view.totalUsd).toBeCloseTo(0.015, 9);
  expect(k.health().level).toBe("ok");
});

test("budget is unlimited by default and the operator can set warn and over levels", () => {
  const k = kernel();
  k.dispatch("cost", { type: "cost.loadPricing", payload: { pricing: { m: pricing } }, actor: "system" });
  k.ingest({ sessionId: "session-test", type: MESSAGE_STOP, payload: { requestId: "r1", model: "m", modelCode: "o1", attempt: 1, usage: usage() } });
  expect(k.view<CostView>("cost").budgetUsd).toBe(0);
  expect(k.dispatch("cost", { type: "cost.setBudget", payload: { budgetUsd: -1 }, actor: "operator" }).ok).toBe(false);
  k.dispatch("cost", { type: "cost.setBudget", payload: { budgetUsd: 0.02, warnRatio: 0.5 }, actor: "operator" });
  expect(k.view<CostView>("cost").level).toBe("warn");
  k.dispatch("cost", { type: "cost.setBudget", payload: { budgetUsd: 0.01 }, actor: "operator" });
  expect(k.view<CostView>("cost").level).toBe("over");
  k.dispatch("cost", { type: "cost.reset", payload: null, actor: "operator" });
  expect(k.view<CostView>("cost").requests).toBe(0);
});

test("snapshot and restore round-trip the ledger state", () => {
  const k = kernel({ DANACO_COST_BUDGET_USD: "3" });
  const state = k.state<Parameters<typeof costLedgerStore.snapshot>[0]>("cost");
  expect(state.budgetUsd).toBe(3);
  const blob = costLedgerStore.snapshot(state);
  expect(costLedgerStore.restore(blob)).toEqual(state);
  expect(costLedgerStore.invariants(state).ok).toBe(true);
});
