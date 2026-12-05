// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/agents/exec-tracker.test.ts
// Responsibility:   Testy śledzenia polecenia w tle i plików przyczyny wyjścia: ostatni wiersz, okresowy zapis stanu oraz odbiór i zapis plików z przyczyną i szczegółem wyjścia.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createExecTracker, normalizeOutput, repeatEvery } from "@danaco-code-cli/engine/agents/exec-tracker.ts";
import {
  EXIT_CAUSE_FILE,
  clearExitCause,
  takeExitCause,
  takeExitDetail,
  writeExitCause,
  writeExitDetail,
} from "@danaco-code-cli/engine/agents/job-files.ts";
import type { JobState } from "@danaco-code-cli/engine/agents/job-state.ts";
import { FakeStore, ManualClock, settleMicrotasks } from "./worker-fakes.ts";

const LIMITS = { trackMs: 2000, lineChars: 800 };
const directories: string[] = [];

afterEach(() => {
  while (directories.length > 0) rmSync(directories.pop() as string, { recursive: true, force: true });
});

function temporaryDirectory(prefix: string): string {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  directories.push(directory);
  return directory;
}

function baseJob(): JobState {
  return {
    state: "working",
    detail: "",
    tempo: "idle",
    template: "exec",
    respawnFlags: [],
    intent: "run",
    sessionId: "s",
    cwd: "/work",
    backend: "daemon",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    firstTerminalAt: null,
  };
}

test("output is normalized into plain lines with carriage returns and escapes removed", () => {
  expect(normalizeOutput("a\r\nb\rc")).toBe("a\nb\nc");
  expect(normalizeOutput("\u001b[31mred\u001b[0m")).toBe("red");
});

test("the tracker reports the last non-empty line", () => {
  const tracker = createExecTracker("abcd1234", new FakeStore(), new ManualClock(), LIMITS);
  tracker.feed("first\nsecond\n\n");
  expect(tracker.lastLine).toBe("second");
  tracker.feed("partial");
  expect(tracker.lastLine).toBe("partial");
  tracker.dispose();
});

test("the tracker writes working while output is fresh and idle afterwards", async () => {
  const clock = new ManualClock();
  const store = new FakeStore();
  store.job = baseJob();
  const tracker = createExecTracker("abcd1234", store, clock, LIMITS);
  tracker.feed("building\n");
  clock.advance(2000);
  await settleMicrotasks();
  const last = store.writes.at(-1);
  expect(last).toMatchObject({ state: "working", tempo: "idle", detail: "building" });
  tracker.dispose();
});

test("an unfinished last line is blocked, then active on new output", async () => {
  const clock = new ManualClock();
  const store = new FakeStore();
  store.job = baseJob();
  const tracker = createExecTracker("abcd1234", store, clock, LIMITS);
  tracker.feed("Continue? [y/n] ");
  clock.advance(4000);
  await settleMicrotasks();
  expect(store.writes.at(-1)).toMatchObject({ state: "blocked", tempo: "blocked" });
  tracker.feed("y\n");
  await settleMicrotasks();
  expect(store.writes.at(-1)).toMatchObject({ state: "working", tempo: "active" });
  tracker.dispose();
});

test("a disposed tracker stops writing state", async () => {
  const clock = new ManualClock();
  const store = new FakeStore();
  store.job = baseJob();
  const tracker = createExecTracker("abcd1234", store, clock, LIMITS);
  tracker.dispose();
  clock.advance(10000);
  await settleMicrotasks();
  expect(store.writes.length).toBe(0);
});

test("a repeating task runs every interval until cancelled", () => {
  const clock = new ManualClock();
  let runs = 0;
  const stop = repeatEvery(clock, 1000, () => runs++);
  clock.advance(3500);
  expect(runs).toBe(3);
  stop();
  clock.advance(5000);
  expect(runs).toBe(3);
});

test("the exit cause is written by the worker and taken exactly once by the supervisor", () => {
  const directory = temporaryDirectory("exit-cause-");
  writeExitCause(directory, "uncaught:TypeError");
  expect(takeExitCause(directory, 65536)).toBe("uncaught:TypeError");
  expect(takeExitCause(directory, 65536)).toBeUndefined();
  expect(existsSync(join(directory, EXIT_CAUSE_FILE))).toBe(false);
});

test("the exit detail is taken only when its first line names the same cause", () => {
  const directory = temporaryDirectory("exit-detail-");
  writeExitDetail(directory, "uncaught:TypeError", "stack line", 20000);
  expect(takeExitDetail(directory, "other", 65536)).toBeUndefined();
  writeExitDetail(directory, "uncaught:TypeError", "stack line", 20000);
  expect(takeExitDetail(directory, "uncaught:TypeError", 65536)).toBe("stack line");
});

test("an overlong or empty detail is not written and an oversized cause file is dropped", () => {
  const directory = temporaryDirectory("exit-limit-");
  writeExitDetail(directory, "cause", "   ", 100);
  writeExitDetail(directory, "cause", "x".repeat(200), 100);
  expect(takeExitDetail(directory, "cause", 65536)).toBeUndefined();
  writeFileSync(join(directory, EXIT_CAUSE_FILE), "y".repeat(100));
  expect(takeExitCause(directory, 10)).toBeUndefined();
  expect(existsSync(join(directory, EXIT_CAUSE_FILE))).toBe(false);
});

test("clearing the exit cause removes both files before the next start", () => {
  const directory = temporaryDirectory("exit-clear-");
  writeExitCause(directory, "cause");
  writeExitDetail(directory, "cause", "detail", 100);
  clearExitCause(directory, 65536);
  expect(existsSync(join(directory, EXIT_CAUSE_FILE))).toBe(false);
  expect(existsSync(join(directory, "exit-detail"))).toBe(false);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
