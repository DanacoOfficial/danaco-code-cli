// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy magazynu okna kontekstu: progi, poziom zajętości, procent zużycia, bloki i kompaktacja.

import { expect, test } from "bun:test";
import { systemClock } from "../../src/shared/index.ts";
import { VirtualClock } from "../../src/core/clock.ts";
import { AppendOnlyJournal } from "../../src/core/journal.ts";
import { EventBus } from "../../src/core/event-bus.ts";
import { SessionKernel } from "../../src/core/session-kernel.ts";
import { resolveCoreConfig } from "../../src/core/keys.ts";
import { contextWindowStore, levelFor, thresholdsFor, usagePercent } from "../../src/core/context-window.ts";
import type { ContextState, ContextView } from "../../src/core/context-window.ts";

const config = resolveCoreConfig({});
const ID = "context";

function kernel(env: Record<string, string> = {}): SessionKernel {
  const k = new SessionKernel("session-ctx", new EventBus(new AppendOnlyJournal(), new VirtualClock("virtual", systemClock), "block", 100), resolveCoreConfig(env));
  k.register(contextWindowStore);
  return k;
}

test("thresholds follow the configured headroom, warn gap, blocked gap and precompute buffer", () => {
  const t = thresholdsFor(200000, 32000, config);
  const fullModel = thresholdsFor(200000, 32000, config, 1000000);
  expect(fullModel.blockedAt).toBe(977000);
  expect(fullModel.compactAt).toBe(167000);
  expect(thresholdsFor(200000, 32000, resolveCoreConfig({ DANACO_CONTEXT_BLOCKING_LIMIT_OVERRIDE: "150000" })).blockedAt).toBe(150000);
  expect(t.effective).toBe(180000);
  expect(t.compactAt).toBe(167000);
  expect(t.warnAt).toBe(147000);
  expect(t.blockedAt).toBe(177000);
  expect(t.precomputeAt).toBe(144000);
  const pct = thresholdsFor(200000, 32000, resolveCoreConfig({ DANACO_CONTEXT_AUTO_COMPACT_PCT: "50" }));
  expect(pct.compactAt).toBe(90000);
  const disabled = thresholdsFor(200000, 32000, resolveCoreConfig({ DANACO_CONTEXT_AUTO_COMPACT_ENABLED: "off" }));
  expect(disabled.enabled).toBe(false);
  expect(disabled.warnAt).toBe(160000);
});

test("the level climbs from ok through warn and compact to blocked with the remaining percentage", () => {
  const t = thresholdsFor(200000, 32000, config);
  expect(levelFor(1000, t)).toEqual({ level: "ok" });
  expect(levelFor(150000, t).level).toBe("warn");
  expect(levelFor(167000, t)).toEqual({ level: "compact", pctLeft: 0 });
  expect(levelFor(178000, t).level).toBe("blocked");
  const disabled = thresholdsFor(200000, 32000, resolveCoreConfig({ DANACO_CONTEXT_AUTO_COMPACT_ENABLED: "0" }));
  expect(levelFor(170000, disabled).level).toBe("warn");
});

test("usage percentages are rounded and clamped and absent usage yields nulls", () => {
  expect(usagePercent(null, 200000)).toEqual({ used: null, remaining: null });
  expect(usagePercent({ input_tokens: 50000, cache_creation_input_tokens: 25000, cache_read_input_tokens: 25000 }, 200000)).toEqual({ used: 50, remaining: 50 });
  expect(usagePercent({ input_tokens: 500000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, 200000)).toEqual({ used: 100, remaining: 0 });
});

test("operator blocks can be added, edited, pinned within the limit and removed", () => {
  const k = kernel({ DANACO_CONTEXT_PIN_MAX: "1" });
  const add = (id: string, tokens: number, pinned = false, segment: "T0" | "T1" | "T2" = "T2") => k.dispatch(ID, { type: "context.addBlock", payload: { id, kind: "message", segment, tokens, pinned, label: id, source: "test" }, actor: "operator" });
  expect(add("a", 100, true).ok).toBe(true);
  expect(add("a", 100).ok).toBe(false);
  expect(add("b", 50, true).ok).toBe(false);
  expect(add("b", 50).ok).toBe(true);
  expect(k.dispatch(ID, { type: "context.pinBlock", payload: { id: "b", pinned: true }, actor: "operator" }).ok).toBe(false);
  k.dispatch(ID, { type: "context.pinBlock", payload: { id: "a", pinned: false }, actor: "operator" });
  expect(k.dispatch(ID, { type: "context.pinBlock", payload: { id: "b", pinned: true }, actor: "operator" }).ok).toBe(true);
  expect(k.dispatch(ID, { type: "context.editBlock", payload: { id: "b", tokens: 75, segment: "T1" }, actor: "operator" }).ok).toBe(true);
  expect(k.dispatch(ID, { type: "context.editBlock", payload: { id: "zzz" }, actor: "operator" }).ok).toBe(false);
  expect(k.dispatch(ID, { type: "context.removeBlock", payload: { id: "a" }, actor: "operator" }).ok).toBe(true);
  const view = k.view<ContextView>(ID);
  expect(view.blocks.map((block) => block.id)).toEqual(["b"]);
  expect(view.segments.T1.tokens).toBe(75);
  expect(view.pinned).toBe(1);
  expect(view.blockTokens).toBe(75);
  expect(view.usedTokens).toBe(75);
});

test("observed api usage drives the level and compaction keeps T0 and pinned blocks and adds a summary", () => {
  const k = kernel();
  k.dispatch(ID, { type: "context.setModel", payload: { contextWindow: 200000, maxOutputTokens: 32000, settingsKey: "opus" }, actor: "system" });
  k.dispatch(ID, { type: "context.setWindowInputs", payload: { optIn1mHonored: true }, actor: "system" });
  k.dispatch(ID, { type: "context.addBlock", payload: { id: "sys", kind: "system", segment: "T0", tokens: 3000, pinned: false, label: "system", source: "engine" }, actor: "system" });
  k.dispatch(ID, { type: "context.addBlock", payload: { id: "pin", kind: "memory", segment: "T1", tokens: 500, pinned: true, label: "memory", source: "operator" }, actor: "operator" });
  k.dispatch(ID, { type: "context.addBlock", payload: { id: "chat", kind: "message", segment: "T2", tokens: 90000, pinned: false, label: "chat", source: "model" }, actor: "model" });
  k.dispatch(ID, { type: "context.observeUsage", payload: { usage: { input_tokens: 100000, cache_creation_input_tokens: 40000, cache_read_input_tokens: 30000 } }, actor: "system" });
  let view = k.view<ContextView>(ID);
  expect(view.window.window).toBe(200000);
  expect(view.usedTokens).toBe(170000);
  expect(view.level.level).toBe("compact");
  expect(view.percent.used).toBe(85);
  expect(k.dispatch(ID, { type: "context.compact", payload: { summaryTokens: 2000, summaryId: "" }, actor: "system" }).ok).toBe(false);
  k.dispatch(ID, { type: "context.compact", payload: { summaryTokens: 2000, summaryId: "sum-1" }, actor: "system" });
  view = k.view<ContextView>(ID);
  expect(view.blocks.map((block) => block.id)).toEqual(["sys", "pin", "sum-1"]);
  expect(view.usedTokens).toBe(5500);
  expect(view.level.level).toBe("ok");
  expect(view.envNotice).toBeUndefined();
  const state = k.state<ContextState>(ID);
  expect(contextWindowStore.restore(contextWindowStore.snapshot(state))).toEqual(state);
  expect(contextWindowStore.invariants(state).ok).toBe(true);
});

test("an unusable window variable is surfaced as a notice while the window falls back to the next source", () => {
  const k = kernel({ DANACO_CONTEXT_AUTO_COMPACT_WINDOW: "banana" });
  expect(k.view<ContextView>(ID).envNotice).toBe('DANACO_CONTEXT_AUTO_COMPACT_WINDOW="banana" isn\'t a usable size, so Danaco Code ignores it. Set it to a size from 100k to 1M, such as 200k or 200000, or unset it.');
  expect(k.dispatch(ID, { type: "context.setModel", payload: { contextWindow: 0, maxOutputTokens: 1, settingsKey: "x" }, actor: "system" }).ok).toBe(false);
});
