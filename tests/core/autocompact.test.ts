// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy wyznaczania okna automatycznej kompaktacji, progów oraz poziomu zajętości kontekstu.

import { expect, test } from "bun:test";
import { resolveCoreConfig } from "../../src/core/keys.ts";
import {
  autoCompactThreshold,
  createAutoCompactor,
  windowInfoFor,
  compactThreshold,
  contextLevel,
  effectiveAutoCompactWindow,
  effectiveModelWindow,
  modelContextLevel,
  parseLooseInteger,
  parseWindowSize,
  precomputeFraction,
  precomputeThreshold,
  resolveAutoCompactWindow,
  shouldPrecompute,
  thresholdOptions,
  windowFromVariable,
  windowVariableNotice,
} from "../../src/core/autocompact.ts";
import type { ModelWindowInfo } from "../../src/core/autocompact.ts";

const config = resolveCoreConfig({});

function model(overrides: Partial<ModelWindowInfo> = {}): ModelWindowInfo {
  return { contextWindow: 1000000, maxOutputTokens: 32000, settingsKey: "opus", apiContextWindowWithoutOptIn: 1000000, longContextWindowWithoutOptIn: 0, recognized: true, optIn1mHonored: false, ...overrides };
}

test("loose integer parsing accepts scientific notation and grouped thousands and otherwise reads leading digits", () => {
  expect(parseLooseInteger("2e5")).toBe(200000);
  expect(Number.isNaN(parseLooseInteger("2.5e0"))).toBe(true);
  expect(parseLooseInteger("200,000")).toBe(200000);
  expect(parseLooseInteger("200_000")).toBe(200000);
  expect(parseLooseInteger(" 300000abc ")).toBe(300000);
  expect(Number.isNaN(parseLooseInteger("abc"))).toBe(true);
});

test("window size parsing applies k and m suffixes, bare thousands only on request, and reports the minimum minus one", () => {
  expect(parseWindowSize("200k", false, config)).toEqual({ kind: "in_range", tokens: 200000, suffixed: true });
  expect(parseWindowSize("1M", false, config)).toEqual({ kind: "in_range", tokens: 1000000, suffixed: true });
  expect(parseWindowSize("250", false, config)).toEqual({ kind: "below_minimum", tokens: 250 });
  expect(parseWindowSize("250", true, config)).toEqual({ kind: "in_range", tokens: 250000, suffixed: false });
  expect(parseWindowSize("99999.6", false, config)).toEqual({ kind: "below_minimum", tokens: 99999 });
  expect(parseWindowSize("2m", false, config)).toEqual({ kind: "above_maximum" });
  expect(parseWindowSize("0", false, config)).toEqual({ kind: "unusable" });
  expect(parseWindowSize("lots", false, config)).toEqual({ kind: "unusable" });
  expect(windowFromVariable("50k", config)).toBe(100000);
  expect(windowFromVariable("5m", config)).toBe(1000000);
  expect(windowFromVariable("nope", config)).toBeUndefined();
  expect(windowFromVariable(undefined, config)).toBeUndefined();
});

test("the window variable notice quotes a truncated, sanitized preview and uses the fixed wording", () => {
  expect(windowVariableNotice("200k", config)).toBeNull();
  expect(windowVariableNotice(undefined, config)).toBeNull();
  expect(windowVariableNotice("50k", config)).toBe('DANACO_CONTEXT_AUTO_COMPACT_WINDOW="50k" reads as 50,000 tokens, so Danaco Code treats it as the 100k minimum. Set it to a size from 100k to 1M, such as 200k or 200000, or unset it.');
  expect(windowVariableNotice("9m", config)).toBe('DANACO_CONTEXT_AUTO_COMPACT_WINDOW="9m" is too large, so Danaco Code treats it as the 1M maximum. Set it to a size from 100k to 1M, such as 200k or 200000, or unset it.');
  const long = `x${"\u0007".repeat(40)}`;
  expect(windowVariableNotice(long, config)).toContain('="x?…" isn\'t a usable size');
});

test("window resolution follows ceiling, variable, per-model settings, defaults and the model sources in order", () => {
  const m = model();
  expect(resolveAutoCompactWindow(m, undefined, config)).toEqual({ window: 1000000, configured: 1000000, source: "auto" });
  expect(resolveAutoCompactWindow(m, 300000, config)).toEqual({ window: 300000, configured: 300000, source: "settings" });
  expect(resolveAutoCompactWindow(m, { byModel: { opus: "auto" }, default: 400000 }, config).source).toBe("auto");
  expect(resolveAutoCompactWindow(m, { byModel: {}, default: 400000 }, config).window).toBe(400000);
  expect(resolveAutoCompactWindow(m, { ceiling: 250000, inner: 300000 }, config)).toEqual({ window: 250000, configured: 250000, source: "settings" });
  expect(resolveAutoCompactWindow(m, { ceiling: 350000, inner: 300000 }, config).window).toBe(300000);
  expect(resolveAutoCompactWindow(m, 300000, resolveCoreConfig({ DANACO_CONTEXT_AUTO_COMPACT_WINDOW: "150k" })).source).toBe("env");
  expect(resolveAutoCompactWindow(model({ clientData: { window: 600000, replacesDefault: false }, experimentWindow: 500000 }), undefined, config).source).toBe("clientdata");
  expect(resolveAutoCompactWindow(model({ clientData: { window: 600000, replacesDefault: false } }), undefined, resolveCoreConfig({ DANACO_CONTEXT_AUTO_COMPACT_ENABLED: "off" })).source).toBe("auto");
  expect(resolveAutoCompactWindow(model({ experimentWindow: 500000 }), undefined, config).source).toBe("experiment");
});

test("model defaults apply the disabled-1M and blocked-credit caps only below the long window", () => {
  const disabled = resolveCoreConfig({ DANACO_CONTEXT_DISABLE_1M_CONTEXT: "1" });
  expect(resolveAutoCompactWindow(model({ contextWindow: 900000, apiContextWindowWithoutOptIn: 900000 }), undefined, disabled)).toEqual({ window: 200000, configured: 200000, source: "model-default" });
  expect(resolveAutoCompactWindow(model(), undefined, disabled).source).toBe("auto");
  expect(resolveAutoCompactWindow(model({ contextWindow: 900000, longContextCreditsBlocked: true }), undefined, config).window).toBe(200000);
  expect(resolveAutoCompactWindow(model({ surfaceDefaultWindow: 500000 }), undefined, config)).toEqual({ window: 500000, configured: 500000, source: "model-default" });
  expect(resolveAutoCompactWindow(model({ surfaceDefaultWindow: 500000, clientData: { window: null, replacesDefault: true } }), undefined, config).source).toBe("auto");
  expect(resolveAutoCompactWindow(model({ contextWindow: 200000, apiContextWindowWithoutOptIn: 1000000 }), undefined, config).source).toBe("model-default");
  expect(resolveAutoCompactWindow(model({ longContextWindowWithoutOptIn: 1000000 }), undefined, config).source).toBe("model-default");
});

test("an unrecognized model without honoured opt-in or confirmed served window resolves as unknown-model", () => {
  expect(resolveAutoCompactWindow(model({ recognized: false }), undefined, config).source).toBe("unknown-model");
  expect(resolveAutoCompactWindow(model({ recognized: false, optIn1mHonored: true }), undefined, config).source).toBe("auto");
  expect(resolveAutoCompactWindow(model({ recognized: false, servedWindow: { declared: 1000000, believed: 1000000 } }), undefined, config).source).toBe("auto");
  expect(resolveAutoCompactWindow(model({ recognized: false, servedWindow: { declared: 1000000, believed: 200000 } }), undefined, config).source).toBe("unknown-model");
  expect(resolveAutoCompactWindow(model({ recognized: false }), undefined, resolveCoreConfig({ DANACO_CONTEXT_DISABLE_UNKNOWN_MODEL_WINDOW_ENFORCEMENT: "true" })).source).toBe("auto");
});

test("thresholds use the headroom, the percentage override, the precompute buffer and the full model window for blocking", () => {
  const options = thresholdOptions(config);
  expect(compactThreshold(180000, options, config)).toBe(167000);
  expect(compactThreshold(180000, thresholdOptions(resolveCoreConfig({ DANACO_CONTEXT_AUTO_COMPACT_PCT: "50" })), config)).toBe(90000);
  expect(compactThreshold(180000, thresholdOptions(resolveCoreConfig({ DANACO_CONTEXT_AUTO_COMPACT_PCT: "150" })), config)).toBe(167000);
  expect(precomputeThreshold(180000, options, config)).toBe(144000);
  const m = model();
  expect(effectiveAutoCompactWindow(m, 200000, config)).toBe(180000);
  expect(effectiveAutoCompactWindow(m, 200000, resolveCoreConfig({ DANACO_CONTEXT_AUTO_COMPACT_ENABLED: "off" }))).toBe(980000);
  expect(effectiveModelWindow(m, config)).toBe(980000);
  expect(autoCompactThreshold(m, 200000, config)).toBe(167000);
  expect(modelContextLevel(178000, m, 200000, config).level).toBe("compact");
  expect(modelContextLevel(978000, m, 200000, config).level).toBe("blocked");
});

test("the level report omits the remaining percentage when the context is fine", () => {
  expect(contextLevel(1000, 180000, thresholdOptions(config), config)).toEqual({ level: "ok" });
  expect(contextLevel(150000, 180000, thresholdOptions(config), config)).toEqual({ level: "warn", pctLeft: 10 });
  const agent = { effectiveWindow: 100000, enabled: true, threshold: 60000 };
  expect(modelContextLevel(60000, model(), undefined, config, agent).level).toBe("compact");
});

test("the precompute buffer table selects exact rows, the default row or falls back to the scalar", () => {
  expect(precomputeFraction(undefined, 200000, "repl", config)).toEqual({ fraction: 0.2, source: "scalar" });
  expect(precomputeFraction("bad", 200000, "repl", config).source).toBe("malformed");
  expect(precomputeFraction({ "200000": { repl: 0.3, sdk: 0.1 } }, 200000, "sdk", config)).toEqual({ fraction: 0.1, source: "table_exact", matchedWindowKey: 200000 });
  expect(precomputeFraction({ default: { repl: 0.25, sdk: 0.15 } }, 500000, "repl", config)).toEqual({ fraction: 0.25, source: "table_default" });
  expect(precomputeFraction({ "300000": { repl: 0.3, sdk: 0.1 } }, 500000, "repl", config).source).toBe("table_no_match");
  expect(precomputeFraction({ "300000": { repl: 1.5, sdk: 0.1 } }, 300000, "repl", config).source).toBe("malformed");
});

test("the precompute decision uses the arm cap on the main lane, pending tokens and the standard window guard", () => {
  const m = model();
  expect(shouldPrecompute(143999, m, 200000, config)).toBe(false);
  expect(shouldPrecompute(143990, m, 200000, config, { pendingTokens: 10 })).toBe(true);
  const armed = resolveCoreConfig({ DANACO_CONTEXT_PRECOMPUTE_ARM_TOKENS: "100000" });
  expect(shouldPrecompute(100000, m, 200000, armed)).toBe(true);
  expect(shouldPrecompute(100000, m, 200000, armed, { lane: "agent" })).toBe(false);
  expect(shouldPrecompute(140000, m, 150000, config)).toBe(false);
  expect(shouldPrecompute(784000, m, undefined, config)).toBe(true);
  expect(shouldPrecompute(783999, m, undefined, config, { pendingTokens: 1000 })).toBe(false);
});

test("windowInfoFor fills required fields with defaults and derives the api window without the 1M opt-in", () => {
  const long = windowInfoFor({ contextWindow: 1000000, maxOutputTokens: 32000 }, config);
  expect(long.apiContextWindowWithoutOptIn).toBe(200000);
  expect(long.settingsKey).toBe("");
  expect(long.recognized).toBe(true);
  expect(long.optIn1mHonored).toBe(false);
  expect(long.longContextWindowWithoutOptIn).toBe(0);
  const standard = windowInfoFor({ contextWindow: 200000, maxOutputTokens: 8192 }, config);
  expect(standard.apiContextWindowWithoutOptIn).toBe(200000);
  const overridden = windowInfoFor({ contextWindow: 1000000, maxOutputTokens: 32000, recognized: false, settingsKey: "sonnet", apiContextWindowWithoutOptIn: 400000 }, config);
  expect(overridden.apiContextWindowWithoutOptIn).toBe(400000);
  expect(overridden.recognized).toBe(false);
  expect(overridden.settingsKey).toBe("sonnet");
});

test("createAutoCompactor derives the threshold from the model window rather than a constant", () => {
  const compactor = createAutoCompactor({ model: "opus", window: model(), setting: undefined, config });
  expect(compactor.threshold()).toBe(autoCompactThreshold(model(), undefined, config));
  expect(compactor.threshold()).toBe(967000);
  expect(compactor.shouldCompact(966999)).toBe(false);
  expect(compactor.shouldCompact(967000)).toBe(true);
});

test("createAutoCompactor honors the percentage override and the disable flag", () => {
  const pct = resolveCoreConfig({ DANACO_CONTEXT_AUTO_COMPACT_PCT: "50" });
  const halved = createAutoCompactor({ model: "opus", window: model(), setting: undefined, config: pct });
  expect(halved.threshold()).toBe(490000);
  expect(halved.shouldCompact(490000)).toBe(true);
  expect(halved.shouldCompact(489999)).toBe(false);
  const off = resolveCoreConfig({ DANACO_CONTEXT_AUTO_COMPACT_ENABLED: "off" });
  const disabled = createAutoCompactor({ model: "opus", window: model(), setting: undefined, config: off });
  expect(disabled.shouldCompact(999999)).toBe(false);
});

test("createAutoCompactor reports the context level and the compaction payload", () => {
  const compactor = createAutoCompactor({ model: "opus", window: model(), setting: undefined, config });
  expect(compactor.level(0)).toEqual({ level: "ok" });
  expect(compactor.level(967000).level).toBe("compact");
  expect(compactor.level(999999).level).toBe("blocked");
  const built = windowInfoFor({ contextWindow: 1000000, maxOutputTokens: 32000 }, config);
  expect(createAutoCompactor({ model: "opus", window: built, setting: undefined, config }).threshold()).toBe(967000);
  expect(compactor.compacted(900000, 120000, 42, "summary-1")).toEqual({
    trigger: "auto",
    preTokens: 900000,
    postTokens: 120000,
    messagesSummarized: 42,
    summaryId: "summary-1",
  });
});
