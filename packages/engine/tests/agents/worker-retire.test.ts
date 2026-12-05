// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/agents/worker-retire.test.ts
// Responsibility:   Testy decyzji o wycofaniu procesu roboczego: kolejność odmów przed odczytem i po odczycie, pusta bezczynna sesja, zaparkowana kopia sesji i porzucona przestarzała wersja.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import {
  isParkedIdleFork,
  retireAfterRead,
  retirePrecheck,
} from "@danaco-code-cli/engine/agents/worker-retire.ts";
import type {
  RetireDecision,
  RetireFacts,
  RetireRead,
  RetireWindows,
} from "@danaco-code-cli/engine/agents/worker-retire.ts";
import type { JobState } from "@danaco-code-cli/engine/agents/job-state.ts";

const NOW = 1_000_000;

const WINDOWS: RetireWindows = {
  idleMs: 10000,
  bridgedMs: 20000,
  adoptBusyMs: 120000,
  emptyIdleGraceMs: 300000,
  deadEpochMs: 172800000,
};

/** Zwraca powód odmowy z decyzji albo `undefined` dla zgody i braku decyzji. */
function reasonOf(decision: RetireDecision | undefined): string | undefined {
  return decision && !decision.retired ? decision.reason : undefined;
}

function facts(partial: Partial<RetireFacts>): RetireFacts {
  return {
    transitioning: false,
    hasOutcome: false,
    attachers: 0,
    hostManaged: false,
    pinned: false,
    adoptedAt: undefined,
    lastInputAt: undefined,
    now: NOW,
    ...partial,
  };
}

function job(partial: Partial<JobState>): JobState {
  return {
    state: "done",
    detail: "",
    tempo: "idle",
    template: "bg",
    respawnFlags: [],
    intent: "task",
    sessionId: "s",
    cwd: "/work",
    backend: "daemon",
    createdAt: new Date(NOW - 1_000_000).toISOString(),
    updatedAt: new Date(NOW - 1_000_000).toISOString(),
    firstTerminalAt: null,
    name: "named",
    inFlight: { tasks: 0, queued: 0, kinds: [] },
    ...partial,
  };
}

function read(partial: Partial<RetireRead>): RetireRead {
  return {
    job: null,
    source: "fleet",
    createdAt: NOW - 1_000_000,
    exec: false,
    staleEligible: false,
    versionKnowsParking: true,
    keepEmptySessions: false,
    shedMonitoringOnly: false,
    ...partial,
  };
}

test("the precheck refuses in the original order before reading state", () => {
  expect(retirePrecheck(facts({ transitioning: true }), WINDOWS)).toEqual({
    retired: false,
    reason: "in-progress",
  });
  expect(reasonOf(retirePrecheck(facts({ hasOutcome: true }), WINDOWS))).toBe("no-state");
  expect(reasonOf(retirePrecheck(facts({ attachers: 1 }), WINDOWS))).toBe("attached");
  expect(reasonOf(retirePrecheck(facts({ hostManaged: true }), WINDOWS))).toBe("host-managed");
  expect(reasonOf(retirePrecheck(facts({ pinned: true }), WINDOWS))).toBe("pinned");
  expect(reasonOf(retirePrecheck(facts({ adoptedAt: NOW - 1000 }), WINDOWS))).toBe("recent-adopt");
  const recent = retirePrecheck(facts({ lastInputAt: NOW - 1000 }), WINDOWS);
  expect(reasonOf(recent)).toBe("recent-input");
  expect(retirePrecheck(facts({}), WINDOWS)).toBeUndefined();
});

test("a spare worker older than the idle window is retired as a stale spare", () => {
  const decision = retireAfterRead(
    facts({}),
    read({ job: null, source: "spare", createdAt: NOW - 20000 }),
    WINDOWS,
  );
  expect(decision).toEqual({ retired: true, cause: "stale-spare", idleMs: 20000 });
});

test("a worker without state and not a spare is refused as no-state", () => {
  const decision = retireAfterRead(facts({}), read({ job: null }), WINDOWS);
  expect(decision).toEqual({ retired: false, reason: "no-state" });
});

test("an empty idle session waits out grace, then retires and drops its directory", () => {
  const empty = job({
    state: "working",
    tempo: "blocked",
    intent: "",
    name: "",
    template: "bg",
    updatedAt: new Date(NOW - 100000).toISOString(),
    createdAt: new Date(NOW - 100000).toISOString(),
  });
  const within = retireAfterRead(facts({}), read({ job: empty }), WINDOWS);
  expect(within).toEqual({ retired: false, reason: "empty-idle-grace" });
  const old = job({
    state: "working",
    tempo: "blocked",
    intent: "",
    name: "",
    updatedAt: new Date(NOW - 400000).toISOString(),
    createdAt: new Date(NOW - 400000).toISOString(),
  });
  const decision = retireAfterRead(facts({}), read({ job: old }), WINDOWS);
  expect(decision.retired).toBe(true);
  if (!decision.retired) return;
  expect(decision.cause).toBe("empty-idle");
  expect(decision.deleteJobDirectory).toBe(true);
});

test("a settled idle job past the grace window retires as settled", () => {
  const settled = job({ updatedAt: new Date(NOW - 50000).toISOString() });
  const decision = retireAfterRead(facts({}), read({ job: settled }), WINDOWS);
  expect(decision.retired).toBe(true);
  if (!decision.retired) return;
  expect(decision.cause).toBe("settled");
});

test("a job still working is not settled", () => {
  const working = job({ state: "working", tempo: "active" });
  const decision = retireAfterRead(facts({}), read({ job: working }), WINDOWS);
  expect(decision).toEqual({ retired: false, reason: "not-settled" });
});

test("in-flight work, a session cron and a routine each block retirement", () => {
  const base = { updatedAt: new Date(NOW - 50000).toISOString() };
  const busy = job({ ...base, inFlight: { tasks: 1, queued: 0, kinds: [] } });
  expect(retireAfterRead(facts({}), read({ job: busy }), WINDOWS).retired).toBe(false);
  const cron = job({ ...base, inFlight: { tasks: 0, queued: 0, kinds: ["session_cron"] } });
  expect(retireAfterRead(facts({}), read({ job: cron }), WINDOWS)).toEqual({
    retired: false,
    reason: "session-cron",
  });
  const routine = job({ ...base, routine: "nightly" });
  expect(retireAfterRead(facts({}), read({ job: routine }), WINDOWS)).toEqual({
    retired: false,
    reason: "routine",
  });
});

test("a drainable artifact watch is shed from the in-flight kinds only when monitors are shed", () => {
  const watching = job({
    updatedAt: new Date(NOW - 50000).toISOString(),
    inFlight: { tasks: 2, queued: 0, kinds: ["artifact_watch", "local_bash"], drainableMonitors: 1 },
  });
  expect(retireAfterRead(facts({}), read({ job: watching }), WINDOWS)).toEqual({
    retired: false,
    reason: "inflight",
  });
  const shed = retireAfterRead(facts({}), read({ job: watching, shedMonitoringOnly: true }), WINDOWS);
  expect(shed.retired).toBe(true);
  if (!shed.retired) return;
  expect(shed.cause).toBe("settled");
});

test("a settled job within the grace window is refused as grace", () => {
  const fresh = job({ updatedAt: new Date(NOW - 5000).toISOString() });
  expect(retireAfterRead(facts({}), read({ job: fresh }), WINDOWS)).toEqual({
    retired: false,
    reason: "grace",
  });
});

test("a parked idle fork is recognized only when the version knows parking", () => {
  const parked = job({
    state: "working",
    tempo: "blocked",
    needs: "send a prompt to start",
    interactiveLineage: true,
  });
  expect(isParkedIdleFork(parked, true)).toBe(true);
  expect(isParkedIdleFork(parked, false)).toBe(false);
});

test("a job without in-flight counters is treated as having work in flight", () => {
  const unknown = job({ updatedAt: new Date(NOW - 50000).toISOString() });
  delete (unknown as { inFlight?: unknown }).inFlight;
  expect(retireAfterRead(facts({}), read({ job: unknown }), WINDOWS)).toEqual({
    retired: false,
    reason: "inflight",
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
