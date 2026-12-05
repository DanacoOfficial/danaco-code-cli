// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/agents/worker-phase.test.ts
// Responsibility:   Testy faz i decyzji uchwytu procesu roboczego: przejścia faz, zakończenie sygnałem, zatrzymanie, restart przestarzałej wersji, droga odpowiedzi i kontrola procesu terminala.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import {
  ARTIFACT_WATCH,
  canEnterPhase,
  describePhase,
  hasInFlightWork,
  hostCheckApplies,
  hostDeathDetail,
  isBootingWorker,
  isDetachedPhase,
  isKillingPhase,
  isRetiringPhase,
  isTransitioningWorker,
  needsSigtermAfterGrace,
  planKill,
  planStop,
  queueOnlyRefusal,
  replySteps,
  staleRespawnAfterRead,
  staleRespawnPrecheck,
  terminalPayload,
} from "@danaco-code-cli/engine/agents/worker-phase.ts";
import type { KillFacts, StaleFacts, WorkerPhase } from "@danaco-code-cli/engine/agents/worker-phase.ts";
import type { JobState } from "@danaco-code-cli/engine/agents/job-state.ts";

const SPAWNING: WorkerPhase = { kind: "spawning" };
const RUNNING: WorkerPhase = { kind: "running" };
const UPGRADING: WorkerPhase = { kind: "upgrading" };
const REAP: WorkerPhase = { kind: "retiring", reason: "reap" };
const GRACE: WorkerPhase = { kind: "retiring", reason: "grace" };
const STOP: WorkerPhase = { kind: "retiring", reason: "stop" };
const RETIRED: WorkerPhase = { kind: "retired", outcome: "done" };
const WINDOWS = { recentInputMs: 3600000, adoptBusyMs: 120000 };
const NOW = 10000000;

function job(patch: Partial<JobState> = {}): JobState {
  return {
    state: "working",
    detail: "",
    tempo: "idle",
    template: "bg",
    respawnFlags: [],
    intent: "work",
    sessionId: "0123456789abcdef",
    cwd: "/work",
    backend: "daemon",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    firstTerminalAt: null,
    ...patch,
  };
}

function killFacts(patch: Partial<KillFacts> = {}): KillFacts {
  return {
    phase: RUNNING,
    unverified: false,
    hasTerminal: true,
    pid: 4242,
    pidRecycled: false,
    handoffLatched: false,
    ...patch,
  };
}

function staleFacts(patch: Partial<StaleFacts> = {}): StaleFacts {
  return {
    exec: false,
    transitioning: false,
    hasOutcome: false,
    workerNewerThanDaemon: false,
    otherChannel: false,
    heldOnGateway: false,
    heldOnSignIn: false,
    attachers: 0,
    versionStale: true,
    lastInputAt: undefined,
    adoptedAt: undefined,
    now: NOW,
    ...patch,
  };
}

test("a phase is described by its kind plus the retiring reason or the retired outcome", () => {
  expect(describePhase(RUNNING)).toBe("running");
  expect(describePhase(GRACE)).toBe("retiring:grace");
  expect(describePhase(RETIRED)).toBe("retired:done");
});

test("no transition leaves the retired phase", () => {
  for (const next of [SPAWNING, RUNNING, UPGRADING, REAP, RETIRED]) {
    expect(canEnterPhase(RETIRED, next)).toBe(false);
  }
});

test("spawning follows upgrading or running, and running and upgrading follow in turn", () => {
  expect(canEnterPhase(UPGRADING, SPAWNING)).toBe(true);
  expect(canEnterPhase(RUNNING, SPAWNING)).toBe(true);
  expect(canEnterPhase(SPAWNING, SPAWNING)).toBe(false);
  expect(canEnterPhase(SPAWNING, RUNNING)).toBe(true);
  expect(canEnterPhase(UPGRADING, RUNNING)).toBe(false);
  expect(canEnterPhase(RUNNING, UPGRADING)).toBe(true);
  expect(canEnterPhase(SPAWNING, UPGRADING)).toBe(false);
});

test("retiring and retired can be entered from every live phase", () => {
  for (const from of [SPAWNING, RUNNING, UPGRADING, REAP, GRACE, STOP]) {
    expect(canEnterPhase(from, REAP)).toBe(true);
    expect(canEnterPhase(from, RETIRED)).toBe(true);
  }
});

test("the retiring reason tells a killed, a retiring and a detached worker apart", () => {
  expect(isKillingPhase(REAP)).toBe(true);
  expect(isRetiringPhase(GRACE)).toBe(true);
  expect(isDetachedPhase(STOP)).toBe(true);
  expect(isKillingPhase(GRACE)).toBe(false);
  expect(isRetiringPhase(RUNNING)).toBe(false);
});

test("a worker is booting without an outcome while upgrading or not yet ready", () => {
  expect(isBootingWorker(RUNNING, false, false)).toBe(true);
  expect(isBootingWorker(UPGRADING, false, true)).toBe(true);
  expect(isBootingWorker(RUNNING, false, true)).toBe(false);
  expect(isBootingWorker(UPGRADING, true, false)).toBe(false);
});

test("a worker is transitioning unless it runs with a terminal and a non-zero pid", () => {
  expect(isTransitioningWorker(RUNNING, true, 4242)).toBe(false);
  expect(isTransitioningWorker(RUNNING, false, 4242)).toBe(true);
  expect(isTransitioningWorker(RUNNING, true, 0)).toBe(true);
  expect(isTransitioningWorker(SPAWNING, true, 4242)).toBe(true);
});

test("kill does nothing for a retired worker", () => {
  expect(planKill(killFacts({ phase: RETIRED }))).toBeUndefined();
});

test("kill records failed for the reason failed, killed otherwise, and latches a handoff", () => {
  expect(planKill(killFacts(), "SIGKILL", "failed")?.outcome).toBe("failed");
  expect(planKill(killFacts())?.outcome).toBe("killed");
  const handoff = planKill(killFacts(), "SIGTERM", "handoff");
  expect(handoff?.outcome).toBe("killed");
  expect(handoff?.handoff).toBe(true);
  expect(planKill(killFacts({ handoffLatched: true }))?.handoff).toBe(true);
});

test("kill defaults to SIGTERM and moves the worker to retiring for reap", () => {
  const plan = planKill(killFacts());
  expect(plan?.signal).toBe("SIGTERM");
  expect(plan?.nextPhase).toEqual({ kind: "retiring", reason: "reap" });
});

test("kill signals the terminal when there is one and settles later", () => {
  const plan = planKill(killFacts());
  expect(plan?.delivery).toBe("terminal");
  expect(plan?.settleNow).toBe(false);
});

test("kill without a terminal signals the process group and settles at once", () => {
  const plan = planKill(killFacts({ hasTerminal: false }));
  expect(plan?.delivery).toBe("process-group");
  expect(plan?.settleNow).toBe(true);
  const recycled = planKill(killFacts({ hasTerminal: false, pidRecycled: true }));
  expect(recycled?.delivery).toBe("none");
  expect(recycled?.settleNow).toBe(true);
});

test("kill of an unverified worker cleans up its socket before settling", () => {
  const plan = planKill(killFacts({ unverified: true }));
  expect(plan?.delivery).toBe("cleanup-unverified");
  expect(plan?.settleNow).toBe(false);
});

test("stop settles a reaped worker with its kill outcome and a retiring worker as done", () => {
  expect(planStop(REAP, "failed")).toEqual({ settle: "failed" });
  expect(planStop(GRACE, "killed")).toEqual({ settle: "done" });
  expect(planStop(RUNNING, "killed")).toEqual({ nextPhase: { kind: "retiring", reason: "stop" } });
  expect(planStop(RETIRED, "killed")).toEqual({ nothing: true });
});

test("SIGTERM follows the grace period for an upgrading or retiring worker", () => {
  expect(needsSigtermAfterGrace(UPGRADING, false)).toBe(true);
  expect(needsSigtermAfterGrace(GRACE, false)).toBe(true);
  expect(needsSigtermAfterGrace(GRACE, true)).toBe(false);
  expect(needsSigtermAfterGrace(RUNNING, false)).toBe(false);
});

test("a job has in-flight work with queued work, cron work or remaining blocking tasks", () => {
  expect(hasInFlightWork(job())).toBe(false);
  expect(hasInFlightWork(job({ inFlight: { tasks: 0, queued: 1, kinds: [] } }))).toBe(true);
  const cron = { tasks: 0, queued: 0, kinds: ["session_cron"] };
  expect(hasInFlightWork(job({ inFlight: cron }))).toBe(true);
  const shell = { tasks: 1, queued: 0, kinds: ["shell"] };
  expect(hasInFlightWork(job({ inFlight: shell }))).toBe(true);
});

test("non-blocking work does not hold a settled job but does hold an unsettled one", () => {
  const dream = { tasks: 1, queued: 0, kinds: ["dream"] };
  expect(hasInFlightWork(job({ state: "done", inFlight: dream }))).toBe(false);
  expect(hasInFlightWork(job({ state: "working", inFlight: dream }))).toBe(true);
});

test("drainable artifact watches count neither as tasks nor as kinds of work", () => {
  const watch = { tasks: 2, queued: 0, kinds: ["artifact_watch"], drainableMonitors: 2 };
  expect(hasInFlightWork(job({ inFlight: watch }))).toBe(false);
  expect(ARTIFACT_WATCH).toBe("artifact_watch");
});

test("a stale respawn is refused before the state read in the documented order", () => {
  const all = staleFacts({ exec: true, transitioning: true, hasOutcome: true });
  expect(staleRespawnPrecheck(all, "sweep", WINDOWS)).toBe("not-stale");
  const moving = staleFacts({ transitioning: true, hasOutcome: true });
  expect(staleRespawnPrecheck(moving, "sweep", WINDOWS)).toBe("in-progress");
  const finished = staleFacts({ hasOutcome: true, workerNewerThanDaemon: true });
  expect(staleRespawnPrecheck(finished, "sweep", WINDOWS)).toBe("no-state");
  const newer = staleFacts({ workerNewerThanDaemon: true, attachers: 1 });
  expect(staleRespawnPrecheck(newer, "sweep", WINDOWS)).toBe("not-stale");
  const held = staleFacts({ heldOnSignIn: true, attachers: 1 });
  expect(staleRespawnPrecheck(held, "sweep", WINDOWS)).toBe("not-stale");
  const attached = staleFacts({ attachers: 1, versionStale: false });
  expect(staleRespawnPrecheck(attached, "sweep", WINDOWS)).toBe("attached");
  const current = staleFacts({ versionStale: false });
  expect(staleRespawnPrecheck(current, "sweep", WINDOWS)).toBe("not-stale");
  expect(staleRespawnPrecheck(staleFacts(), "sweep", WINDOWS)).toBeUndefined();
});

test("recent input makes a stale worker busy unless the respawn was triggered by attach", () => {
  const recent = staleFacts({ lastInputAt: NOW - 1000 });
  expect(staleRespawnPrecheck(recent, "sweep", WINDOWS)).toBe("busy");
  expect(staleRespawnPrecheck(recent, "attach", WINDOWS)).toBeUndefined();
  const old = staleFacts({ lastInputAt: NOW - 3600001 });
  expect(staleRespawnPrecheck(old, "sweep", WINDOWS)).toBeUndefined();
});

test("after the state read a stale respawn is refused for input, no state and adoption", () => {
  const read = { readStartedAt: NOW - 50, job: job(), pinned: false, parkedIdleFork: false };
  const typed = staleFacts({ lastInputAt: NOW - 10 });
  expect(staleRespawnAfterRead(typed, read, "attach", WINDOWS)).toBe("busy");
  const missing = { ...read, job: null };
  expect(staleRespawnAfterRead(staleFacts(), missing, "sweep", WINDOWS)).toBe("no-state");
  const adopted = staleFacts({ adoptedAt: NOW - 1000 });
  expect(staleRespawnAfterRead(adopted, read, "sweep", WINDOWS)).toBe("busy");
  expect(staleRespawnAfterRead(adopted, read, "attach", WINDOWS)).toBeUndefined();
});

test("a settled job is respawned on a sweep only when it is pinned", () => {
  const settled = job({ state: "done", tempo: "idle" });
  const read = { readStartedAt: NOW, job: settled, pinned: false, parkedIdleFork: false };
  expect(staleRespawnAfterRead(staleFacts(), read, "sweep", WINDOWS)).toBe("settled");
  const pinned = { ...read, pinned: true };
  expect(staleRespawnAfterRead(staleFacts(), pinned, "sweep", WINDOWS)).toBeUndefined();
  expect(staleRespawnAfterRead(staleFacts(), read, "attach", WINDOWS)).toBeUndefined();
});

test("an unsettled job must be idle or a parked fork with in-flight work to be respawned", () => {
  const active = job({ tempo: "active" });
  const read = { readStartedAt: NOW, job: active, pinned: false, parkedIdleFork: false };
  expect(staleRespawnAfterRead(staleFacts(), read, "sweep", WINDOWS)).toBe("busy");
  const blocked = job({ tempo: "blocked", inFlight: { tasks: 0, queued: 0, kinds: [] } });
  const parked = { ...read, job: blocked, parkedIdleFork: true };
  expect(staleRespawnAfterRead(staleFacts(), parked, "sweep", WINDOWS)).toBeUndefined();
  const working = job({ inFlight: { tasks: 1, queued: 0, kinds: ["shell"] } });
  const busy = { ...read, job: working };
  expect(staleRespawnAfterRead(staleFacts(), busy, "sweep", WINDOWS)).toBe("inflight");
});

test("a reply tries the rendezvous first without state, when blocked or for the next turn", () => {
  const base = { hasState: true, blocked: false, nextTurn: false, exec: false, hasTerminal: true };
  expect(replySteps(base)).toEqual(["terminal-paste"]);
  expect(replySteps({ ...base, hasState: false })).toEqual(["rendezvous", "terminal-paste"]);
  expect(replySteps({ ...base, blocked: true })).toEqual(["rendezvous", "refuse"]);
  expect(replySteps({ ...base, nextTurn: true })).toEqual(["rendezvous", "refuse"]);
});

test("a reply to an exec job is written raw and a blocked exec job is not refused", () => {
  const exec = { hasState: true, blocked: true, nextTurn: false, exec: true, hasTerminal: true };
  expect(replySteps(exec)).toEqual(["rendezvous", "terminal-raw"]);
  expect(replySteps({ ...exec, blocked: false, hasTerminal: false })).toEqual(["rendezvous"]);
});

test("a queue-only reply is refused for a rejected token, no client or no connection", () => {
  expect(queueOnlyRefusal(true, true, true)).toBe("the worker rejected the rendezvous token");
  expect(queueOnlyRefusal(false, false, false)).toBe("no rendezvous client");
  expect(queueOnlyRefusal(false, true, false)).toBe("the rendezvous is not connected");
  expect(queueOnlyRefusal(false, true, true)).toBeUndefined();
});

test("a session reply is pasted in brackets and an exec reply is written as is", () => {
  expect(terminalPayload("hi", false)).toBe("\x1B[200~hi\x1B[201~");
  expect(terminalPayload("hi", true)).toBe("hi");
});

test("the terminal-host check needs a pid and a terminal, no outcome and no kill", () => {
  expect(hostCheckApplies(4242, false, false, true)).toBe(true);
  expect(hostCheckApplies(0, false, false, true)).toBe(false);
  expect(hostCheckApplies(4242, true, false, true)).toBe(false);
  expect(hostCheckApplies(4242, false, true, true)).toBe(false);
  expect(hostCheckApplies(4242, false, false, false)).toBe(false);
  expect(hostDeathDetail(true)).toContain("the command was not run again");
  expect(hostDeathDetail(false)).toContain("press Enter to restart");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
