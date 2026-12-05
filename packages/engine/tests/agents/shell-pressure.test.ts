// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/agents/shell-pressure.test.ts
// Responsibility:   Moduł shell-pressure.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import {
  DEFAULT_SHELL_PRESSURE_CONFIG,
  applyShellPressure,
  idleReached,
  selectReapable,
} from "@danaco-code-cli/engine/agents/shell-pressure.ts";
import type { ProcessProbe, ProcessSample, ReapTarget } from "@danaco-code-cli/engine/agents/shell-pressure.ts";

const NOW = 1_000_000;

function sample(pid: number, overrides: Partial<ProcessSample> = {}): ProcessSample {
  return { pid, state: "sleeping", lastActivityMs: NOW, ...overrides };
}

function fakeProbe(samples: ProcessSample[], failPid?: number): ProcessProbe {
  return {
    list: () => samples,
    reap: (target: ReapTarget) => target.pid !== failPid,
  };
}

test("the default config is enabled and caps the process count", () => {
  expect(DEFAULT_SHELL_PRESSURE_CONFIG.enabled).toBe(true);
  expect(DEFAULT_SHELL_PRESSURE_CONFIG.maxProcesses).toBeGreaterThan(0);
});

test("a disabled guard selects nothing and reports every process as remaining", () => {
  const plan = selectReapable([sample(1), sample(2)], { enabled: false, maxProcesses: 1, reapIdleMs: 1 }, NOW);
  expect(plan.enabled).toBe(false);
  expect(plan.targets).toEqual([]);
  expect(plan.remaining).toBe(2);
});

test("zombies are always reaped and protected processes never are", () => {
  const plan = selectReapable(
    [sample(1, { state: "zombie" }), sample(2, { state: "zombie", protectedProcess: true })],
    { enabled: true, maxProcesses: 0, reapIdleMs: 0 },
    NOW,
  );
  expect(plan.targets).toEqual([{ pid: 1, reason: "zombie" }]);
});

test("idle processes beyond the threshold are reaped, fresh ones are kept", () => {
  const plan = selectReapable(
    [sample(1, { lastActivityMs: NOW - 10000 }), sample(2, { lastActivityMs: NOW - 100 })],
    { enabled: true, maxProcesses: 0, reapIdleMs: 5000 },
    NOW,
  );
  expect(plan.targets).toEqual([{ pid: 1, reason: "idle" }]);
});

test("idle reaping is off when the threshold is zero", () => {
  expect(idleReached(sample(1, { lastActivityMs: 0 }), 0, NOW)).toBe(false);
  expect(idleReached(sample(1, { state: "zombie", lastActivityMs: 0 }), 5000, NOW)).toBe(false);
  expect(idleReached(sample(1, { lastActivityMs: NOW - 6000 }), 5000, NOW)).toBe(true);
});

test("the surplus over the cap is reaped from the longest idle first", () => {
  const plan = selectReapable(
    [sample(1, { lastActivityMs: NOW - 100 }), sample(2, { lastActivityMs: NOW - 9000 }), sample(3, { lastActivityMs: NOW - 5000 })],
    { enabled: true, maxProcesses: 1, reapIdleMs: 0 },
    NOW,
  );
  expect(plan.targets.map((item) => item.pid)).toEqual([2, 3]);
  expect(plan.targets.every((item) => item.reason === "over-cap")).toBe(true);
});

test("applying the plan reaps the selected processes and leaves failures as remaining", () => {
  const report = applyShellPressure(fakeProbe([sample(1, { state: "zombie" }), sample(2, { state: "zombie" })], 2), { enabled: true, maxProcesses: 0, reapIdleMs: 0 }, NOW);
  expect(report.reaped.map((item) => item.pid)).toEqual([1]);
  expect(report.failed).toEqual([2]);
  expect(report.remaining).toBe(1);
});

test("a disabled guard reaps nothing when applied", () => {
  let reaps = 0;
  const probe: ProcessProbe = { list: () => [sample(1, { state: "zombie" })], reap: () => { reaps += 1; return true; } };
  const report = applyShellPressure(probe, { enabled: false, maxProcesses: 0, reapIdleMs: 0 }, NOW);
  expect(report.enabled).toBe(false);
  expect(reaps).toBe(0);
  expect(report.remaining).toBe(1);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
