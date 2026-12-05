// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/core/diagnostics.test.ts
// Responsibility:   Testy magazynu diagnostyki: dziennik błędów, wolne operacje, alert, metryki i zerowanie.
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
import { DEFAULT_ALERT_TTL_MS, DEFAULT_ERROR_LOG_LIMIT, DEFAULT_SLOW_OPERATION_WINDOW_MS, METRIC_NAMES, diagnosticsStore, liveAlert, liveSlowOperations, metricKey } from "@danaco-code-cli/engine/core/diagnostics.ts";
import type { DiagnosticsState, DiagnosticsView } from "@danaco-code-cli/engine/core/diagnostics.ts";

const ID = "diagnostics";

function kernel(startAt = 100000): { k: SessionKernel; clock: VirtualClock } {
  const clock = new VirtualClock("virtual", systemClock, startAt);
  const k = new SessionKernel("session-d", new EventBus(new AppendOnlyJournal(), clock, "block", 100), resolveCoreConfig({}));
  k.register(diagnosticsStore);
  return { k, clock };
}

const state = (k: SessionKernel): DiagnosticsState => k.state<DiagnosticsState>(ID);

test("the error log keeps only the most recent entries once the ring is full", () => {
  const { k } = kernel();
  for (let i = 0; i < DEFAULT_ERROR_LOG_LIMIT + 5; i++) k.dispatch(ID, { type: "diagnostics.recordError", payload: { message: `error ${i}`, code: "E" }, actor: "system" });
  expect(state(k).errors.length).toBe(DEFAULT_ERROR_LOG_LIMIT);
  expect(state(k).errors[0]?.message).toBe("error 5");
  expect(state(k).errors.at(-1)?.code).toBe("E");
  expect(k.dispatch(ID, { type: "diagnostics.recordError", payload: { message: "" }, actor: "system" }).ok).toBe(false);
  expect(k.health().level).toBe("degraded");
});

test("slow operations expire after the window and expired ones are dropped when a new one arrives", () => {
  const { k, clock } = kernel();
  k.dispatch(ID, { type: "diagnostics.recordSlowOperation", payload: { name: "read", durationMs: 3000 }, actor: "system" });
  expect(liveSlowOperations(state(k), clock.now()).length).toBe(1);
  expect(liveSlowOperations(state(k), clock.now() + DEFAULT_SLOW_OPERATION_WINDOW_MS).length).toBe(0);
  clock.advance(DEFAULT_SLOW_OPERATION_WINDOW_MS + 1);
  k.dispatch(ID, { type: "diagnostics.recordSlowOperation", payload: { name: "write", durationMs: 100 }, actor: "system" });
  expect(state(k).slowOperations.map((operation) => operation.name)).toEqual(["write"]);
  expect(k.dispatch(ID, { type: "diagnostics.recordSlowOperation", payload: { name: "x", durationMs: -1 }, actor: "system" }).ok).toBe(false);
});

test("the dev bar alert is visible until its ttl passes and defaults to the info level", () => {
  const { k, clock } = kernel();
  k.dispatch(ID, { type: "diagnostics.recordAlert", payload: { text: "heads up" }, actor: "system" });
  expect(liveAlert(state(k), clock.now())?.level).toBe("info");
  expect(liveAlert(state(k), clock.now() + DEFAULT_ALERT_TTL_MS - 1)?.text).toBe("heads up");
  expect(liveAlert(state(k), clock.now() + DEFAULT_ALERT_TTL_MS)).toBeUndefined();
  expect(k.dispatch(ID, { type: "diagnostics.recordAlert", payload: { text: "" }, actor: "system" }).ok).toBe(false);
});

test("metrics accumulate per name and attribute set and unknown names or non-finite values are rejected", () => {
  const { k } = kernel();
  k.dispatch(ID, { type: "diagnostics.recordMetric", payload: { name: "token.usage.input", value: 100, attributes: { model: "m" } }, actor: "system" });
  k.dispatch(ID, { type: "diagnostics.recordMetric", payload: { name: "token.usage.input", value: 50, attributes: { model: "m" } }, actor: "system" });
  k.dispatch(ID, { type: "diagnostics.recordMetric", payload: { name: "cost.usage", value: 0.25 }, actor: "system" });
  expect(state(k).metrics[metricKey("token.usage.input", { model: "m" })]).toEqual({ sum: 150, count: 2 });
  expect(state(k).metrics["cost.usage"]).toEqual({ sum: 0.25, count: 1 });
  expect(metricKey("a", { z: "1", b: "2" })).toBe("a{b=2,z=1}");
  expect(k.dispatch(ID, { type: "diagnostics.recordMetric", payload: { name: "nope" as never, value: 1 }, actor: "system" }).ok).toBe(false);
  expect(k.dispatch(ID, { type: "diagnostics.recordMetric", payload: { name: "cost.usage", value: Number.POSITIVE_INFINITY }, actor: "system" }).ok).toBe(false);
  expect(METRIC_NAMES).toContain("active_time.total");
});

test("reset clears everything and the view exposes errors, live operations and metrics", () => {
  const { k } = kernel();
  k.dispatch(ID, { type: "diagnostics.recordError", payload: { message: "boom" }, actor: "system" });
  k.dispatch(ID, { type: "diagnostics.recordSlowOperation", payload: { name: "slow", durationMs: 5 }, actor: "system" });
  k.dispatch(ID, { type: "diagnostics.recordMetric", payload: { name: "commit.count", value: 1 }, actor: "system" });
  const view = k.view<DiagnosticsView>(ID);
  expect(view.errors.length).toBe(1);
  expect(view.slowOperations.length).toBe(1);
  expect(view.metrics["commit.count"]?.count).toBe(1);
  k.dispatch(ID, { type: "diagnostics.reset", payload: null, actor: "operator" });
  expect(state(k).errors).toEqual([]);
  expect(state(k).metrics).toEqual({});
  expect(k.health().level).toBe("ok");
  expect(diagnosticsStore.restore(diagnosticsStore.snapshot(state(k)))).toEqual(state(k));
  expect(diagnosticsStore.invariants(state(k)).ok).toBe(true);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
