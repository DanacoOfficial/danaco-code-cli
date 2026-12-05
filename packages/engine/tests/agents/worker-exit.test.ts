// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/agents/worker-exit.test.ts
// Responsibility:   Testy decyzji po wyjściu procesu roboczego: rachunek szybkich awarii, reakcja na kod i sygnał oraz teksty szczegółów i komunikatów.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import {
  CAUSE_SETCWD,
  CAUSE_SPARE_POSTCLAIM,
  accountExit,
  cleanText,
  clip,
  clipMiddle,
  decideExit,
  describeExit,
} from "@danaco-code-cli/engine/agents/worker-exit.ts";
import type { ExitFacts, ExitThresholds } from "@danaco-code-cli/engine/agents/worker-exit.ts";
import type { WorkerPhase } from "@danaco-code-cli/engine/agents/worker-phase.ts";

const THRESHOLDS: ExitThresholds = {
  fastCrashMs: 5000,
  fastCrashLimit: 3,
  stableUptimeMs: 300000,
  launcherExitMs: 12000,
  errorTailChars: 200,
  causeDetailChars: 300,
};

const RUNNING: WorkerPhase = { kind: "running" };

function facts(partial: Partial<ExitFacts>): ExitFacts {
  return {
    code: 1,
    signal: undefined,
    phase: RUNNING,
    killOutcome: "killed",
    exec: false,
    workerReady: true,
    attempt: 1,
    uptimeMs: 60000,
    hostWoke: false,
    fastCrashStreak: 0,
    lastExitCause: undefined,
    preInitTail: undefined,
    launcher: undefined,
    hostStderr: undefined,
    exitCause: undefined,
    causeDetail: undefined,
    cwd: "/work",
    cwdMissing: false,
    spareCwdMissing: false,
    execLastLine: undefined,
    lowMemory: false,
    ...partial,
  };
}

test("text helpers strip escapes, clip at the end and clip in the middle", () => {
  expect(cleanText("a\u001b[31m b \tc")).toBe("a b c");
  expect(clip("abcdef", 4)).toBe("abc…");
  expect(clip("abc", 4)).toBe("abc");
  expect(clipMiddle("abcdefghij", 2, 2)).toBe("ab … ij");
  expect(describeExit(3, "SIGTERM")).toBe("SIGTERM (3)");
  expect(describeExit(3, undefined)).toBe("exit 3");
});

test("a non-zero exit shortly after spawn counts as a fast crash and grows the streak", () => {
  const accounting = accountExit(facts({ uptimeMs: 1000, fastCrashStreak: 1 }), THRESHOLDS);
  expect(accounting.fast).toBe(true);
  expect(accounting.fastCrashStreak).toBe(2);
});

test("a host wake-up suppresses the fast-crash count", () => {
  const accounting = accountExit(facts({ uptimeMs: 1000, hostWoke: true }), THRESHOLDS);
  expect(accounting.fast).toBe(false);
  expect(accounting.fastCrashStreak).toBe(0);
});

test("a long uptime before exit is accounted as a stable run", () => {
  const accounting = accountExit(facts({ uptimeMs: 400000 }), THRESHOLDS);
  expect(accounting.stable).toBe(true);
});

test("a reaping worker settles with the kill outcome", () => {
  const reaping: WorkerPhase = { kind: "retiring", reason: "reap" };
  const input = facts({ phase: reaping, killOutcome: "failed" });
  const action = decideExit(input, accountExit(input, THRESHOLDS), THRESHOLDS);
  expect(action).toEqual({ kind: "settle", outcome: "failed" });
});

test("an upgrading worker asks for a respawn", () => {
  const input = facts({ phase: { kind: "upgrading" } });
  const action = decideExit(input, accountExit(input, THRESHOLDS), THRESHOLDS);
  expect(action.kind).toBe("upgrade-respawn");
});

test("a clean exit settles as done", () => {
  const input = facts({ code: 0 });
  const action = decideExit(input, accountExit(input, THRESHOLDS), THRESHOLDS);
  expect(action).toEqual({ kind: "settle", outcome: "done" });
});

test("a command settles with its last line on success and is killed on an interrupt signal", () => {
  const ok = facts({ exec: true, code: 0, execLastLine: "built ok" });
  expect(decideExit(ok, accountExit(ok, THRESHOLDS), THRESHOLDS)).toEqual({
    kind: "settle",
    outcome: "done",
    patch: { detail: "built ok" },
  });
  const interrupted = facts({ exec: true, code: 130, signal: "SIGINT", execLastLine: "stopped" });
  const action = decideExit(interrupted, accountExit(interrupted, THRESHOLDS), THRESHOLDS);
  expect(action).toEqual({
    kind: "settle",
    outcome: "killed",
    patch: { state: "stopped", detail: "SIGINT (130) — stopped" },
  });
});

test("a session that dies before it is ready reports an exit before init", () => {
  const input = facts({ workerReady: false, attempt: 2, code: 1 });
  const action = decideExit(input, accountExit(input, THRESHOLDS), THRESHOLDS);
  expect(action.kind).toBe("settle");
  if (action.kind !== "settle") return;
  expect(action.patch?.detail).toBe("exit 1 before init");
});

test("three fast crashes in a row settle as crashed with the within-window detail", () => {
  const input = facts({ uptimeMs: 1000, fastCrashStreak: 2 });
  const accounting = accountExit(input, THRESHOLDS);
  const action = decideExit(input, accounting, THRESHOLDS);
  expect(action.kind).toBe("settle");
  if (action.kind !== "settle") return;
  expect(action.patch?.detail).toBe("exit 1 within 5s of spawn ×3");
});

test("an ordinary crash asks for a respawn and resets the attempt after a stable run", () => {
  const input = facts({ uptimeMs: 400000, code: 1 });
  const action = decideExit(input, accountExit(input, THRESHOLDS), THRESHOLDS);
  expect(action.kind).toBe("respawn");
  if (action.kind !== "respawn") return;
  expect(action.resetAttempt).toBe(true);
});

test("a launcher that exits zero before readiness is a crash about exec", () => {
  const input = facts({ launcher: "/wrap", code: 0, workerReady: false, uptimeMs: 500 });
  const action = decideExit(input, accountExit(input, THRESHOLDS), THRESHOLDS);
  expect(action.kind).toBe("settle");
  if (action.kind !== "settle") return;
  expect(action.patch?.detail).toContain("must exec, not daemonize");
});

test("a missing working directory on boot is reported as cwd gone", () => {
  const input = facts({ code: 1, exitCause: "setcwd", cwdMissing: true, cwd: "/gone" });
  const action = decideExit(input, accountExit(input, THRESHOLDS), THRESHOLDS);
  expect(action).toEqual({ kind: "cwd-gone", via: "boot", cwd: "/gone" });
});

test("the exit cause constants keep the values written by the worker process", () => {
  expect(CAUSE_SETCWD).toBe("setcwd");
  expect(CAUSE_SPARE_POSTCLAIM).toBe("spare_postclaim:");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
