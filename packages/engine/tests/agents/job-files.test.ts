// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/agents/job-files.test.ts
// Responsibility:   Testy plików zadań w tle na prawdziwym katalogu: odczyt i zapis stanu zadania oraz odczyt, kwarantanna i zmiana rejestru procesów roboczych.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  parseJobState,
  readJobState,
  readRosterFile,
  updateRoster,
  writeJobState,
} from "@danaco-code-cli/engine/agents/job-files.ts";
import type { JobState } from "@danaco-code-cli/engine/agents/job-state.ts";
import { createKeyedQueue } from "@danaco-code-cli/shared/index.ts";
import type { Clock } from "@danaco-code-cli/shared/index.ts";

const MAX_BYTES = 8388608;
const LIMITS = { maxBytes: MAX_BYTES, maxCells: 10000 };

const directories: string[] = [];

afterEach(() => {
  while (directories.length > 0) rmSync(directories.pop() as string, { recursive: true, force: true });
});

function directory(): string {
  const created = mkdtempSync(join(tmpdir(), "danaco-jobs-"));
  directories.push(created);
  return created;
}

function clockAt(now: number): Clock {
  return { now: () => now, monotonicNow: () => now, setTimeout: () => () => {} };
}

function stateRecord(patch: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    state: "working",
    detail: "building",
    tempo: "active",
    template: "bg",
    intent: "ship it",
    sessionId: "0123456789abcdef",
    cwd: "/work",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:05:00.000Z",
    ...patch,
  };
}

function workerRecord(): Record<string, unknown> {
  return {
    pid: 4242,
    sessionId: "0123abcd-session",
    rendezvousSock: "/run/rv.sock",
    startedAt: 1000,
    attempt: 1,
    cwd: "/work",
    dispatch: {
      proto: 1,
      short: "0123abcd",
      sessionId: "0123abcd-session",
      createdAt: 1000,
      cwd: "/work",
      launch: { mode: "prompt", args: [] },
    },
  };
}

function rosterDeps() {
  return { queue: createKeyedQueue(), clock: clockAt(7000), supervisorPid: 88, limits: LIMITS };
}

function mode(path: string): number {
  return statSync(path).mode & 0o777;
}

test("a saved state needs its text fields and defaults its flags and first terminal time", () => {
  const job = parseJobState(stateRecord());
  expect(job?.respawnFlags).toEqual([]);
  expect(job?.firstTerminalAt).toBeNull();
  expect(job?.backend).toBe("daemon");
  expect(parseJobState(stateRecord({ intent: 7 }))).toBeUndefined();
  expect(parseJobState(stateRecord({ respawnFlags: "--x" }))).toBeUndefined();
  expect(parseJobState("text")).toBeUndefined();
});

test("a saved state without a tempo is blocked with the legacy flag and idle without it", () => {
  const legacy = stateRecord({ tempo: undefined, needs_you: true });
  const blocked = parseJobState(legacy) as (JobState & Record<string, unknown>) | undefined;
  expect(blocked?.tempo).toBe("blocked");
  expect(blocked?.needs_you).toBeUndefined();
  expect(parseJobState(stateRecord({ tempo: "strange" }))?.tempo).toBe("idle");
});

test("a saved state always reads back with the daemon backend and keeps unknown fields", () => {
  const raw = stateRecord({ backend: "remote", futureField: { nested: true } });
  const job = parseJobState(raw) as (JobState & Record<string, unknown>) | undefined;
  expect(job?.backend).toBe("daemon");
  expect(job?.futureField).toEqual({ nested: true });
});

test("a settled saved state gains a last terminal time from its first or update time", () => {
  const settled = parseJobState(stateRecord({ state: "done", tempo: "idle" }));
  expect(settled?.lastTerminalAt).toBe("2026-01-01T00:05:00.000Z");
  const first = "2026-01-01T00:01:00.000Z";
  const withFirst = stateRecord({ state: "done", tempo: "idle", firstTerminalAt: first });
  const earlier = parseJobState(withFirst);
  expect(earlier?.lastTerminalAt).toBe(first);
  expect(parseJobState(stateRecord())?.lastTerminalAt).toBeUndefined();
});

test("reading a job with no state file reports it as absent", async () => {
  expect(await readJobState(directory(), MAX_BYTES)).toEqual({ kind: "absent" });
});

test("a state file that is not a regular file or is too large is rejected unread", async () => {
  const notFile = directory();
  mkdirSync(join(notFile, "state.json"));
  expect(await readJobState(notFile, MAX_BYTES)).toEqual({
    kind: "rejected",
    reason: "not a regular file",
  });
  const large = directory();
  writeFileSync(join(large, "state.json"), JSON.stringify(stateRecord()));
  expect(await readJobState(large, 10)).toEqual({ kind: "rejected", reason: "too large" });
});

test("a state file with broken JSON or a failed schema is rejected with the reason", async () => {
  const broken = directory();
  writeFileSync(join(broken, "state.json"), "{nope");
  expect(await readJobState(broken, MAX_BYTES)).toEqual({
    kind: "rejected",
    reason: "not valid JSON",
  });
  const invalid = directory();
  writeFileSync(join(invalid, "state.json"), JSON.stringify({ state: "working" }));
  expect(await readJobState(invalid, MAX_BYTES)).toEqual({
    kind: "rejected",
    reason: "schema validation failed",
  });
});

test("a written state is indented JSON for its owner only and reads back equal", async () => {
  const dir = directory();
  const job = parseJobState(stateRecord({ state: "done", tempo: "idle" })) as JobState;
  await writeJobState(dir, job, createKeyedQueue());
  const path = join(dir, "state.json");
  expect(mode(path)).toBe(0o600);
  const text = readFileSync(path, "utf8");
  expect(text.startsWith('{\n  "state": "done"')).toBe(true);
  const read = await readJobState(dir, MAX_BYTES);
  if (read.kind !== "ok") throw new Error("expected a state");
  expect(read.job).toEqual(job);
  expect(readdirSync(dir)).toEqual(["state.json"]);
});

test("writing normalises the state so an unsettled job loses a stale terminal stamp", async () => {
  const dir = directory();
  const stale = { ...(parseJobState(stateRecord()) as JobState), lastTerminalAt: "2026-01-01" };
  await writeJobState(dir, stale, createKeyedQueue());
  const read = await readJobState(dir, MAX_BYTES);
  if (read.kind !== "ok") throw new Error("expected a state");
  expect(read.job.lastTerminalAt).toBeUndefined();
});

test("a missing roster file reads as an empty roster that did not fail", async () => {
  const read = await readRosterFile(join(directory(), "roster.json"), 77, 5000, LIMITS);
  expect(read.action).toBe("none");
  expect(read.roster).toEqual({ proto: 1, supervisorPid: 77, updatedAt: 5000, workers: {} });
});

test("a valid roster file is read with its workers", async () => {
  const path = join(directory(), "roster.json");
  const raw = { proto: 1, supervisorPid: 5, updatedAt: 9, workers: { "0123abcd": workerRecord() } };
  writeFileSync(path, JSON.stringify(raw));
  const read = await readRosterFile(path, 77, 5000, LIMITS);
  expect(read.action).toBe("none");
  expect(read.roster.supervisorPid).toBe(5);
  expect(read.roster.workers["0123abcd"]?.pid).toBe(4242);
});

test("an oversize or unparseable roster file is quarantined under a corrupt name", async () => {
  const dir = directory();
  const path = join(dir, "roster.json");
  writeFileSync(path, "x".repeat(200));
  const oversize = await readRosterFile(path, 77, 5000, { maxBytes: 100, maxCells: 10000 });
  expect(oversize.action).toBe("quarantined");
  expect(oversize.roster.parseFailed).toBe(true);
  expect(readdirSync(dir)).toEqual(["roster.json.corrupt.5000"]);
  writeFileSync(path, "{nope");
  const broken = await readRosterFile(path, 77, 6000, LIMITS);
  expect(broken.action).toBe("quarantined");
  expect(readdirSync(dir).sort()).toEqual(["roster.json.corrupt.5000", "roster.json.corrupt.6000"]);
});

test("a roster path that is not a regular file is removed", async () => {
  const dir = directory();
  const path = join(dir, "roster.json");
  mkdirSync(path);
  const read = await readRosterFile(path, 77, 5000, LIMITS);
  expect(read.action).toBe("removed");
  expect(read.roster.parseFailed).toBe(true);
  expect(readdirSync(dir)).toEqual([]);
});

test("a roster with a malformed worker is quarantined and reports its orphans", async () => {
  const dir = directory();
  const path = join(dir, "roster.json");
  const raw = { proto: 1, supervisorPid: 5, updatedAt: 9, workers: { "0123abcd": { pid: 1 } } };
  writeFileSync(path, JSON.stringify(raw));
  const read = await readRosterFile(path, 77, 5000, LIMITS);
  expect(read.action).toBe("quarantined");
  expect(read.orphaned).toBe(1);
});

test("updating the roster stamps it and writes it for the owner in a private folder", async () => {
  const dir = join(directory(), "daemon");
  const path = join(dir, "roster.json");
  const deps = rosterDeps();
  const stamped = await updateRoster(path, () => undefined, deps);
  expect(stamped).toEqual({ proto: 1, supervisorPid: 88, updatedAt: 7000, workers: {} });
  expect(mode(path)).toBe(0o600);
  expect(mode(dir)).toBe(0o700);
  expect(readFileSync(path, "utf8").startsWith('{\n  "proto": 1')).toBe(true);
});

test("roster updates run one after another so neither change is lost", async () => {
  const path = join(directory(), "roster.json");
  const deps = rosterDeps();
  const record = workerRecord() as never;
  const first = updateRoster(path, (roster) => void (roster.workers["aaaaaaaa"] = record), deps);
  const second = updateRoster(path, (roster) => void (roster.workers["bbbbbbbb"] = record), deps);
  await Promise.all([first, second]);
  const read = await readRosterFile(path, 88, 8000, LIMITS);
  expect(Object.keys(read.roster.workers).sort()).toEqual(["aaaaaaaa", "bbbbbbbb"]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
