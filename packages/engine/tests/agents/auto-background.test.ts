// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/agents/auto-background.test.ts
// Responsibility:   Moduł auto-background.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import {
  AUTO_BACKGROUND_FLOOR_MS,
  DEFAULT_AUTO_BACKGROUND_CONFIG,
  autoBackgroundActive,
  autoBackgroundCap,
  classifyForBackground,
  evaluateAutoBackground,
  resolveAutoBackgroundTimeout,
} from "@danaco-code-cli/engine/agents/auto-background.ts";
import type { AutoBackgroundClassifier } from "@danaco-code-cli/engine/agents/auto-background.ts";

const enabled = { enabled: true, timeoutMs: 5000, classifierModel: "" };

test("the default config is disabled and holds no classifier model", () => {
  expect(DEFAULT_AUTO_BACKGROUND_CONFIG.enabled).toBe(false);
  expect(DEFAULT_AUTO_BACKGROUND_CONFIG.timeoutMs).toBe(0);
});

test("auto-background stays off when not allowed, disabled or without a positive cap", () => {
  expect(autoBackgroundActive({ requestedTimeoutMs: 9000, isMainAgent: true, canAutoBackground: false, config: enabled })).toBe(false);
  expect(autoBackgroundActive({ requestedTimeoutMs: 9000, isMainAgent: true, canAutoBackground: true })).toBe(false);
  expect(autoBackgroundActive({ requestedTimeoutMs: 9000, isMainAgent: true, canAutoBackground: true, config: { enabled: true, timeoutMs: 0, classifierModel: "" } })).toBe(false);
  expect(autoBackgroundActive({ requestedTimeoutMs: 9000, isMainAgent: true, canAutoBackground: true, config: enabled })).toBe(true);
});

test("the cap comes from config for the main agent and from the parent cap for a subagent", () => {
  expect(autoBackgroundCap({ requestedTimeoutMs: 1, isMainAgent: true, canAutoBackground: true, config: enabled })).toBe(5000);
  expect(autoBackgroundCap({ requestedTimeoutMs: 1, isMainAgent: false, canAutoBackground: true, subagentCapMs: 2000, config: enabled })).toBe(2000);
  expect(autoBackgroundCap({ requestedTimeoutMs: 1, isMainAgent: false, canAutoBackground: true, config: enabled })).toBe(0);
});

test("the effective timeout is the requested value when auto-background is off", () => {
  expect(resolveAutoBackgroundTimeout({ requestedTimeoutMs: 9000, isMainAgent: true, canAutoBackground: false, config: enabled })).toBe(9000);
});

test("the effective timeout clamps to the cap and never drops below the floor", () => {
  expect(resolveAutoBackgroundTimeout({ requestedTimeoutMs: 9000, isMainAgent: true, canAutoBackground: true, config: enabled })).toBe(5000);
  const tiny = resolveAutoBackgroundTimeout({ requestedTimeoutMs: 9000, isMainAgent: true, canAutoBackground: true, config: { enabled: true, timeoutMs: 10, classifierModel: "" } });
  expect(tiny).toBe(AUTO_BACKGROUND_FLOOR_MS);
  expect(resolveAutoBackgroundTimeout({ requestedTimeoutMs: 500, isMainAgent: true, canAutoBackground: true, config: enabled })).toBe(500);
});

test("the decision is disabled without active auto-background", () => {
  const decision = evaluateAutoBackground({ requestedTimeoutMs: 9000, isMainAgent: true, canAutoBackground: false, config: enabled, elapsedMs: 100000 });
  expect(decision.background).toBe(false);
  expect(decision.reason).toBe("disabled");
});

test("the classifier vote overrides the timer either way", () => {
  const no = evaluateAutoBackground({ requestedTimeoutMs: 9000, isMainAgent: true, canAutoBackground: true, config: enabled, elapsedMs: 100000, classifierVote: false });
  expect(no).toMatchObject({ background: false, reason: "classifier-no" });
  const yes = evaluateAutoBackground({ requestedTimeoutMs: 9000, isMainAgent: true, canAutoBackground: true, config: enabled, elapsedMs: 0, classifierVote: true });
  expect(yes).toMatchObject({ background: true, reason: "classifier-yes" });
});

test("without a vote the timer decides", () => {
  const within = evaluateAutoBackground({ requestedTimeoutMs: 9000, isMainAgent: true, canAutoBackground: true, config: enabled, elapsedMs: 1000 });
  expect(within).toMatchObject({ background: false, reason: "within-timeout", effectiveTimeoutMs: 5000 });
  const elapsed = evaluateAutoBackground({ requestedTimeoutMs: 9000, isMainAgent: true, canAutoBackground: true, config: enabled, elapsedMs: 6000 });
  expect(elapsed).toMatchObject({ background: true, reason: "timeout-elapsed" });
});

test("the classifier port is skipped without a model and used with one", async () => {
  const classifier: AutoBackgroundClassifier = { classify: async () => true };
  expect(await classifyForBackground("ls", { enabled: true, timeoutMs: 1, classifierModel: "" }, classifier)).toBeUndefined();
  expect(await classifyForBackground("ls", { enabled: true, timeoutMs: 1, classifierModel: "fast" })).toBeUndefined();
  expect(await classifyForBackground("ls", { enabled: true, timeoutMs: 1, classifierModel: "fast" }, classifier)).toBe(true);
  expect(await classifyForBackground("ls")).toBeUndefined();
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
