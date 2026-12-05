// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/agents/roster.test.ts
// Responsibility:   Testy rejestru procesów roboczych: żywotność, kontrola pliku, odczyt z naprawą oraz przejmowanie.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import {
  adoptedHasEmptyInFlight,
  adoptedState,
  adoptedTempo,
  adoptionCandidates,
  classifyLiveness,
  inspectRosterFile,
  isLiveWorker,
  parseRoster,
  partitionByLiveness,
  stampRoster,
} from "@danaco-code-cli/engine/agents/roster.ts";
import type { LivenessProbe, RosterEntry } from "@danaco-code-cli/engine/agents/roster.ts";
import { AWAITING_PROMPT } from "@danaco-code-cli/engine/agents/job-state.ts";

const MAX_CELLS = 10000;

function probe(alive: boolean, startMatches: boolean, zombie: boolean): LivenessProbe {
  return {
    pidAlive: () => alive,
    procStartMatches: async () => startMatches,
    isZombie: async () => zombie,
  };
}

function worker(patch: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    pid: 4242,
    sessionId: "0123abcd-session",
    rendezvousSock: "/run/danaco/rv.sock",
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
    ...patch,
  };
}

function entry(patch: Partial<RosterEntry> = {}): RosterEntry {
  return { short: "0123abcd", pid: 4242, state: "running", tempo: "active", ...patch };
}

test("liveness reports a dead pid, then a start-time mismatch, then a zombie", async () => {
  expect(await classifyLiveness(1, undefined, probe(false, false, true))).toBe("dead_pid");
  expect(await classifyLiveness(1, "t", probe(true, false, true))).toBe("procstart_mismatch");
  expect(await classifyLiveness(1, "t", probe(true, true, true))).toBe("zombie");
  expect(await classifyLiveness(1, "t", probe(true, true, false))).toBe("live");
  expect(await isLiveWorker(1, "t", probe(true, true, false))).toBe(true);
  expect(await isLiveWorker(1, "t", probe(true, true, true))).toBe(false);
});

test("a roster file that is not regular is removed and an oversize one is quarantined", () => {
  expect(inspectRosterFile(false, 10, 100)).toBe("remove");
  expect(inspectRosterFile(true, 101, 100)).toBe("quarantine");
  expect(inspectRosterFile(true, 100, 100)).toBe("proceed");
});

test("a valid roster is read with its workers and no healed fields", () => {
  const raw = { proto: 1, supervisorPid: 77, updatedAt: 5000, workers: { "0123abcd": worker() } };
  const read = parseRoster(raw, 1, 9000, MAX_CELLS);
  expect(read.roster.parseFailed).toBeUndefined();
  expect(read.roster.supervisorPid).toBe(77);
  expect(read.roster.workers["0123abcd"]?.attempt).toBe(1);
  expect(read.healed).toEqual([]);
  expect(read.orphaned).toBe(0);
});

test("non-finite roster stamps are healed to zero and reported by name", () => {
  const raw = { proto: 1, supervisorPid: "x", updatedAt: null, workers: {} };
  const read = parseRoster(raw, 1, 9000, MAX_CELLS);
  expect(read.roster.supervisorPid).toBe(0);
  expect(read.roster.updatedAt).toBe(0);
  expect(read.healed).toEqual(["supervisorPid", "updatedAt"]);
});

test("a roster with a malformed worker is replaced by an empty roster flagged parseFailed", () => {
  const raw = { proto: 1, supervisorPid: 77, updatedAt: 5000, workers: { "0123abcd": { pid: 1 } } };
  const read = parseRoster(raw, 12, 9000, MAX_CELLS);
  expect(read.roster.parseFailed).toBe(true);
  expect(read.roster.workers).toEqual({});
  expect(read.roster.supervisorPid).toBe(12);
  expect(read.orphaned).toBe(1);
});

test("a roster with a malformed short id or an unsupported protocol fails to parse", () => {
  const badKey = { proto: 1, supervisorPid: 1, updatedAt: 1, workers: { NOTHEX: worker() } };
  expect(parseRoster(badKey, 1, 1, MAX_CELLS).roster.parseFailed).toBe(true);
  const badProto = { proto: 2, supervisorPid: 1, updatedAt: 1, workers: {} };
  expect(parseRoster(badProto, 1, 1, MAX_CELLS).roster.parseFailed).toBe(true);
  expect(parseRoster("not an object", 1, 1, MAX_CELLS).roster.parseFailed).toBe(true);
});

test("a worker record keeps a pending upgrade respawn and drops any other pending value", () => {
  const upgrade = { "0123abcd": worker({ pendingRespawn: "upgrade" }) };
  const raw = { proto: 1, supervisorPid: 1, updatedAt: 1, workers: upgrade };
  const kept = parseRoster(raw, 1, 1, MAX_CELLS).roster.workers["0123abcd"];
  expect(kept?.pendingRespawn).toBe("upgrade");
  const other = { "0123abcd": worker({ pendingRespawn: "later" }) };
  const raw2 = { proto: 1, supervisorPid: 1, updatedAt: 1, workers: other };
  const dropped = parseRoster(raw2, 1, 1, MAX_CELLS).roster.workers["0123abcd"];
  expect(dropped?.pendingRespawn).toBeUndefined();
});

test("a worker record carries unknown keys, including __proto__, to the next write unchanged", () => {
  const record = JSON.parse(
    JSON.stringify(worker()).slice(0, -1) + ',"futureField":5,"__proto__":{"inherited":true}}',
  ) as Record<string, unknown>;
  const raw = { proto: 1, supervisorPid: 1, updatedAt: 1, workers: { "0123abcd": record } };
  const parsed = parseRoster(raw, 1, 1, MAX_CELLS).roster.workers["0123abcd"];
  expect(parsed?.extras).toBeDefined();
  expect(Object.keys(parsed?.extras ?? {})).toEqual(["futureField", "__proto__"]);
  expect(Object.getPrototypeOf(parsed?.extras)).toBe(Object.prototype);
  const written = stampRoster(parseRoster(raw, 1, 1, MAX_CELLS).roster, 1, 1).workers["0123abcd"];
  expect(Object.keys(written ?? {})).toContain("__proto__");
  expect(JSON.parse(JSON.stringify(written)).futureField).toBe(5);
  expect(JSON.stringify(written)).toContain('"__proto__":{"inherited":true}');
});

test("stamping a roster sets the supervisor pid and time and drops the parse-failed flag", () => {
  const failed = parseRoster("broken", 1, 1, MAX_CELLS).roster;
  const stamped = stampRoster(failed, 55, 7000);
  expect(stamped.supervisorPid).toBe(55);
  expect(stamped.updatedAt).toBe(7000);
  expect("parseFailed" in stamped).toBe(false);
});

test("adoption considers only valid, unknown, non-spare and non-dying workers", () => {
  const entries = [
    entry({ short: "aaaaaaaa" }),
    entry({ short: "bbbbbbbb" }),
    entry({ short: "cccccccc", source: "spare" }),
    entry({ short: "dddddddd", dying: true }),
    entry({ short: "NOTVALID" }),
  ];
  const candidates = adoptionCandidates(entries, new Set(["bbbbbbbb"]));
  expect(candidates.map((candidate) => candidate.short)).toEqual(["aaaaaaaa"]);
});

test("adoption keeps live workers and prunes the others with their liveness reason", () => {
  const candidates = [entry({ short: "aaaaaaaa" }), entry({ short: "bbbbbbbb" })];
  const split = partitionByLiveness(candidates, ["live", "zombie"]);
  expect(split.adopt.map((candidate) => candidate.short)).toEqual(["aaaaaaaa"]);
  expect(split.pruned).toEqual([{ short: "bbbbbbbb", reason: "zombie" }]);
});

test("an adopted active running worker awaits a prompt, or idles when on a routine", () => {
  expect(adoptedTempo(entry())).toEqual({ tempo: "blocked", needs: AWAITING_PROMPT });
  expect(adoptedTempo(entry({ state: "starting" }))).toEqual({
    tempo: "blocked",
    needs: AWAITING_PROMPT,
  });
  expect(adoptedTempo(entry({ routine: "nightly" }))).toEqual({ tempo: "idle" });
});

test("any other adopted worker keeps its own tempo and needs", () => {
  const idle = adoptedTempo(entry({ tempo: "idle", needs: "review" }));
  expect(idle).toEqual({ tempo: "idle", needs: "review" });
  expect(adoptedTempo(entry({ state: "done" }))).toEqual({ tempo: "active" });
});

test("an adopted transient state is stored as working and a terminal state gets empty work", () => {
  expect(adoptedState("resuming")).toBe("working");
  expect(adoptedState("blocked")).toBe("blocked");
  expect(adoptedHasEmptyInFlight("done")).toBe(true);
  expect(adoptedHasEmptyInFlight("working")).toBe(false);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
