// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/core/context-window.test.ts
// Responsibility:   Testy okna kontekstu: progi, poziom zajętości, raport `/context` i tekst wskaźnika.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { resolveCoreConfig } from "@danaco-code-cli/engine/core/keys.ts";
import { catalogWindowInfo, contextReport, levelFor, modelWindowInfo, thresholdsFor } from "@danaco-code-cli/engine/core/context-window.ts";
import { ModelCatalog, catalogDefaults } from "@danaco-code-cli/engine/core/model-catalog.ts";

const config = resolveCoreConfig({});

test("thresholds follow the configured headroom, warn gap and blocked gap", () => {
  const t = thresholdsFor(200000, 32000, config);
  const fullModel = thresholdsFor(200000, 32000, config, 1000000);
  expect(fullModel.blockedAt).toBe(977000);
  expect(fullModel.compactAt).toBe(167000);
  expect(thresholdsFor(200000, 32000, resolveCoreConfig({ DANACO_CODE_CLI_CONTEXT_BLOCKING_LIMIT_OVERRIDE: "150000" })).blockedAt).toBe(150000);
  expect(t.effective).toBe(180000);
  expect(t.compactAt).toBe(167000);
  expect(t.warnAt).toBe(147000);
  expect(t.blockedAt).toBe(177000);
  const pct = thresholdsFor(200000, 32000, resolveCoreConfig({ DANACO_CODE_CLI_CONTEXT_AUTO_COMPACT_PCT: "50" }));
  expect(pct.compactAt).toBe(90000);
  const disabled = thresholdsFor(200000, 32000, resolveCoreConfig({ DANACO_CODE_CLI_CONTEXT_AUTO_COMPACT_ENABLED: "off" }));
  expect(disabled.enabled).toBe(false);
  expect(disabled.warnAt).toBe(160000);
});

test("the level climbs from ok through warn and compact to blocked with the remaining percentage", () => {
  const t = thresholdsFor(200000, 32000, config);
  expect(levelFor(1000, t)).toEqual({ level: "ok" });
  expect(levelFor(150000, t).level).toBe("warn");
  expect(levelFor(167000, t)).toEqual({ level: "compact", pctLeft: 0 });
  expect(levelFor(178000, t).level).toBe("blocked");
  const disabled = thresholdsFor(200000, 32000, resolveCoreConfig({ DANACO_CODE_CLI_CONTEXT_AUTO_COMPACT_ENABLED: "0" }));
  expect(levelFor(170000, disabled).level).toBe("warn");
  expect(levelFor(disabled.blockedAt, disabled).level).toBe("blocked");
});

function report(usedTokens: number, env: Record<string, string> = {}, setting: number | undefined = undefined, compactEnabled = true) {
  const model = modelWindowInfo(200000, 64000, "danaco-haiku-4-5", {});
  return contextReport({ usedTokens, model, setting, compactEnabled }, resolveCoreConfig(env));
}

test("the context report follows the worked example of a 200k window with 64k output", () => {
  const ok = report(100000);
  expect([ok.thresholds.effective, ok.thresholds.compactAt, ok.thresholds.warnAt, ok.thresholds.blockedAt]).toEqual([180000, 167000, 147000, 177000]);
  expect(ok.level).toEqual({ level: "ok" });
  expect(ok.indicator).toBeUndefined();
  expect(report(150000).level.level).toBe("warn");
  expect(report(170000).level.level).toBe("compact");
  expect(report(178000).level.level).toBe("blocked");
  expect(report(10000, { DANACO_CODE_CLI_CONTEXT_AUTO_COMPACT_PCT: "50" }).thresholds.compactAt).toBe(90000);
});

test("the indicator text matches the original wording for each window source and compaction switch", () => {
  expect(report(150000).indicator).toBe("83% context used");
  expect(report(150000).source).toBe("auto");
  const fromEnv = report(150000, { DANACO_CODE_CLI_CONTEXT_AUTO_COMPACT_WINDOW: "200k" });
  expect(fromEnv.source).toBe("env");
  expect(fromEnv.indicator).toBe("10% until auto-compact");
  const fromSetting = report(120000, {}, 150000);
  expect([fromSetting.source, fromSetting.autoCompactWindow, fromSetting.thresholds.compactAt]).toEqual(["settings", 150000, 117000]);
  expect(fromSetting.indicator).toBe("0% until auto-compact");
  expect(report(170000, { DANACO_CODE_CLI_CONTEXT_AUTO_COMPACT_ENABLED: "false" }).indicator).toBe("Context low (6% remaining) · Run /compact to compact & continue");
  expect(report(170000, {}, undefined, false).indicator).toBe("Context low (6% remaining)");
  expect(report(10, { DANACO_CODE_CLI_CONTEXT_AUTO_COMPACT_WINDOW: "5" }).notice).toContain("so Danaco Code treats it as the 100k minimum");
  const unusable = report(10, { DANACO_CODE_CLI_CONTEXT_AUTO_COMPACT_WINDOW: "banana" });
  expect(unusable.notice).toBe('DANACO_CODE_CLI_CONTEXT_AUTO_COMPACT_WINDOW="banana" isn\'t a usable size, so Danaco Code ignores it. Set it to a size from 100k to 1M, such as 200k or 200000, or unset it.');
  expect(unusable.autoCompactWindow).toBe(200000);
});

test("window sources of the model families follow the built-in catalog: auto below the opt-in window, model-default for an unclamped maximum or a native 1M window", () => {
  const catalog = new ModelCatalog([], catalogDefaults(config));
  const source = (model: string, env: Record<string, string> = {}) => {
    const settings = resolveCoreConfig(env);
    const info = catalogWindowInfo(catalog, model, settings);
    const report = contextReport({ usedTokens: 0, model: info, setting: undefined, compactEnabled: true }, settings);
    return [info.contextWindow, info.apiContextWindowWithoutOptIn, info.longContextWindowWithoutOptIn, report.source];
  };
  expect(source("danaco-haiku-4-5")).toEqual([200000, 200000, 0, "auto"]);
  expect(source("claude-sonnet-4-5")).toEqual([200000, 200000, 0, "auto"]);
  expect(source("claude-sonnet-4-6")).toEqual([200000, 1000000, 0, "model-default"]);
  expect(source("claude-opus-4-8")).toEqual([1000000, 1000000, 1000000, "model-default"]);
  expect(source("danaco-fable-5-2")).toEqual([1000000, 1000000, 1000000, "model-default"]);
  expect(source("model-without-family")).toEqual([1000000, 0, 0, "unknown-model"]);
  expect(source("claude-opus-4-8", { DANACO_CODE_CLI_CONTEXT_DISABLE_1M_CONTEXT: "true" })[2]).toBe(0);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
