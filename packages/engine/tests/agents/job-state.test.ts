// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/agents/job-state.test.ts
// Responsibility:   Testy stanu zadania w tle: klasyfikacja stanu, rozliczenie zadania i obraz zadania bez procesu roboczego.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import {
  AWAITING_PROMPT,
  ENDED_WHILE_OFF,
  STARTING_DETAIL,
  displayWithoutWorker,
  initialJobState,
  isBlockedResumable,
  isOneShot,
  isRespawnable,
  isSettled,
  normalizeForWrite,
  outcomeOf,
  settleJob,
  shouldSelfWake,
  tempoFromLegacy,
  wakesItself,
} from "@danaco-code-cli/engine/agents/job-state.ts";
import type { JobState } from "@danaco-code-cli/engine/agents/job-state.ts";

const T0 = Date.parse("2026-01-01T00:00:00.000Z");
const HOUR = 3600000;
const thresholds = { orphanGraceMs: 5000, deadEpochMs: 48 * HOUR };

function iso(offsetMs: number): string {
  return new Date(T0 + offsetMs).toISOString();
}

function job(patch: Partial<JobState> = {}): JobState {
  return {
    state: "working",
    detail: "running tests",
    tempo: "active",
    template: "bg",
    respawnFlags: [],
    intent: "do the work",
    sessionId: "0123456789abcdef",
    cwd: "/work",
    backend: "daemon",
    createdAt: iso(0),
    updatedAt: iso(0),
    firstTerminalAt: null,
    ...patch,
  };
}

test("outcomeOf maps done, failed and stopped to an outcome and every other state to null", () => {
  expect(outcomeOf("done")).toBe("success");
  expect(outcomeOf("failed")).toBe("failure");
  expect(outcomeOf("stopped")).toBe("stopped");
  expect(outcomeOf("working")).toBeNull();
});

test("a job is settled only when its state is terminal and its tempo is not active", () => {
  expect(isSettled(job({ state: "done", tempo: "idle" }))).toBe(true);
  expect(isSettled(job({ state: "done", tempo: "active" }))).toBe(false);
  expect(isSettled(job({ state: "working", tempo: "idle" }))).toBe(false);
});

test("an exec job without respawn flags is a one-shot that is not respawnable", () => {
  const oneShot = job({ template: "exec", respawnFlags: [] });
  expect(isOneShot(oneShot)).toBe(true);
  expect(isRespawnable(oneShot)).toBe(false);
  expect(isOneShot(job({ template: "exec", respawnFlags: ["--model", "o1"] }))).toBe(false);
  expect(isRespawnable(job())).toBe(true);
});

test("a blocked job is resumable unless it is a one-shot", () => {
  expect(isBlockedResumable(job({ state: "blocked" }))).toBe(true);
  expect(isBlockedResumable(job({ state: "blocked", template: "exec" }))).toBe(false);
});

test("settling does nothing for a missing, a settled or a failed blocked-resumable job", () => {
  expect(settleJob(undefined, "failed", "x", {}, thresholds, T0).kind).toBe("none");
  const settled = job({ state: "done", tempo: "idle" });
  expect(settleJob(settled, "failed", "x", {}, thresholds, T0).kind).toBe("none");
  const blocked = job({ state: "blocked", tempo: "blocked" });
  expect(settleJob(blocked, "failed", "x", {}, thresholds, T0).kind).toBe("none");
});

test("settling as failed strips the respawning suffix, idles the job and clears its work", () => {
  const source = job({
    detail: "building; respawning",
    needs: "approval",
    inFlight: { tasks: 2, queued: 0, kinds: ["shell"] },
  });
  const result = settleJob(source, "failed", "worker exited", {}, thresholds, T0 + 1000);
  expect(result.kind).toBe("settled");
  if (result.kind === "none") return;
  expect(result.job.state).toBe("failed");
  expect(result.job.detail).toBe("building");
  expect(result.job.tempo).toBe("idle");
  expect(result.job.inFlight).toBeUndefined();
  expect(result.job.needs).toBeUndefined();
  expect(result.job.firstTerminalAt).toBe(iso(1000));
  expect(result.job.lastTerminalAt).toBe(iso(1000));
});

test("settling as failed falls back to the given detail when the job has no detail", () => {
  const result = settleJob(job({ detail: "" }), "failed", "worker exited", {}, thresholds, T0);
  expect(result.kind === "none" ? "" : result.job.detail).toBe("worker exited");
});

test("settling as crashed stores the failed state with the given detail", () => {
  const result = settleJob(job(), "crashed", "segfault", {}, thresholds, T0);
  expect(result.kind === "none" ? "" : result.job.state).toBe("failed");
  expect(result.kind === "none" ? "" : result.job.detail).toBe("segfault");
});

test("settling as stopped stores the detail stopped and keeps the first terminal time", () => {
  const source = job({ firstTerminalAt: iso(-5000) });
  const result = settleJob(source, "stopped", "ignored", {}, thresholds, T0);
  expect(result.kind === "none" ? "" : result.job.detail).toBe("stopped");
  expect(result.kind === "none" ? "" : result.job.firstTerminalAt).toBe(iso(-5000));
});

test("an auto-resume job that failed past the dead-epoch age is settled as stopped", () => {
  const now = T0 + 49 * HOUR;
  const result = settleJob(job(), "failed", "x", { resumable: "auto-resume" }, thresholds, now);
  expect(result.kind).toBe("dead-epoch");
  if (result.kind === "none") return;
  expect(result.job.state).toBe("stopped");
  expect(result.job.detail).toBe(ENDED_WHILE_OFF);
  expect(result.job.lastTerminalAt).toBe(iso(0));
  expect(result.job.firstTerminalAt).toBe(iso(0));
  expect(result.job.deadEpochReapedAt).toBe(new Date(now).toISOString());
  expect(result.job.reapedMidWorkAt).toBeUndefined();
});

test("an auto-resume job that failed inside the dead-epoch age records reapedMidWorkAt", () => {
  const now = T0 + HOUR;
  const result = settleJob(job(), "failed", "x", { resumable: "auto-resume" }, thresholds, now);
  expect(result.kind).toBe("settled");
  if (result.kind === "none") return;
  expect(result.job.state).toBe("failed");
  expect(result.job.reapedMidWorkAt).toBe(iso(0));
  expect(result.job.deadEpochReapedAt).toBeUndefined();
});

test("a wake-only job that failed records reapedUnsettledAt", () => {
  const result = settleJob(job(), "failed", "x", { resumable: "wake-only" }, thresholds, T0 + 10);
  expect(result.kind === "none" ? "" : result.job.reapedUnsettledAt).toBe(iso(0));
});

test("a one-shot job is never treated as a dead epoch", () => {
  const source = job({ template: "exec" });
  const now = T0 + 49 * HOUR;
  const result = settleJob(source, "failed", "x", { resumable: "auto-resume" }, thresholds, now);
  expect(result.kind).toBe("settled");
});

test("an unsettled job is displayed unchanged while live, young or already settled", () => {
  const source = job();
  expect(displayWithoutWorker(source, true, T0 + HOUR, thresholds)).toBe(source);
  expect(displayWithoutWorker(source, false, T0 + 1000, thresholds)).toBe(source);
  const settled = job({ state: "done", tempo: "idle" });
  expect(displayWithoutWorker(settled, false, T0 + HOUR, thresholds)).toBe(settled);
});

test("a kept job awaiting its first prompt is displayed unchanged without a live worker", () => {
  const source = job({
    intent: "",
    needs: AWAITING_PROMPT,
    tempo: "blocked",
    keptBy: { pid: 4242 },
  });
  expect(displayWithoutWorker(source, false, T0 + HOUR, thresholds)).toBe(source);
});

test("an old unsettled job without a live worker is displayed as failed and idle", () => {
  const source = job({ detail: "compiling; respawning", needs: "x" });
  const shown = displayWithoutWorker(source, false, T0 + HOUR, thresholds);
  expect(shown.state).toBe("failed");
  expect(shown.tempo).toBe("idle");
  expect(shown.detail).toBe("compiling");
  expect(shown.needs).toBeUndefined();
});

test("an old blocked-resumable job without a live worker stays blocked with no work", () => {
  const source = job({
    state: "blocked",
    tempo: "active",
    inFlight: { tasks: 1, queued: 0, kinds: ["agent"] },
  });
  const shown = displayWithoutWorker(source, false, T0 + HOUR, thresholds);
  expect(shown.state).toBe("blocked");
  expect(shown.tempo).toBe("blocked");
  expect(shown.inFlight).toBeUndefined();
});

test("a new job starts working, active, daemon-backed and short-named from its session", () => {
  const created = initialJobState(
    { sessionId: "0123456789abcdef", cwd: "/work", template: "bg", intent: "go" },
    iso(0),
  );
  expect(created.state).toBe("working");
  expect(created.detail).toBe(STARTING_DETAIL);
  expect(created.tempo).toBe("active");
  expect(created.backend).toBe("daemon");
  expect(created.daemonShort).toBe("01234567");
  expect(created.resumeSessionId).toBe("0123456789abcdef");
  expect(created.firstTerminalAt).toBeNull();
});

test("session_cron work needs a self-wake mark once its wake fired without keepalive", () => {
  expect(shouldSelfWake(undefined)).toBe(false);
  expect(shouldSelfWake({ tasks: 1, queued: 0, kinds: ["shell"] })).toBe(false);
  expect(shouldSelfWake({ tasks: 1, queued: 0, kinds: ["session_cron"] })).toBe(true);
  const fired = { tasks: 1, queued: 0, kinds: ["session_cron"], wake: { fires: 1 } };
  expect(shouldSelfWake(fired)).toBe(true);
  const unfired = { tasks: 1, queued: 0, kinds: ["session_cron"], wake: { fires: 0 } };
  expect(shouldSelfWake(unfired)).toBe(false);
  const kept = {
    tasks: 1,
    queued: 0,
    kinds: ["session_cron"],
    wake: { fires: 3, keepalive: true as const },
  };
  expect(shouldSelfWake(kept)).toBe(false);
});

test("normalizing for write marks self-wake, stamps settled jobs and clears stale stamps", () => {
  const cron = job({ inFlight: { tasks: 1, queued: 0, kinds: ["session_cron"] } });
  expect(normalizeForWrite(cron).selfWake).toBe(true);
  const settled = job({ state: "done", tempo: "idle", updatedAt: iso(500), selfWake: true });
  const written = normalizeForWrite(settled);
  expect(written.selfWake).toBeUndefined();
  expect(written.lastTerminalAt).toBe(iso(500));
  const stale = job({ lastTerminalAt: iso(100) });
  expect(normalizeForWrite(stale).lastTerminalAt).toBeUndefined();
});

test("a job wakes itself with a routine, a self-wake mark, cron work or a loop intent", () => {
  expect(wakesItself(job())).toBe(false);
  expect(wakesItself(job({ routine: "nightly" }))).toBe(true);
  expect(wakesItself(job({ selfWake: true }))).toBe(true);
  expect(wakesItself(job({ intent: "  /LOOP check the build" }))).toBe(true);
  expect(wakesItself(job({ initialPrompt: "/loop 5m status" }))).toBe(true);
});

test("a missing tempo becomes blocked when the legacy flag is set and idle otherwise", () => {
  expect(tempoFromLegacy(undefined, true)).toBe("blocked");
  expect(tempoFromLegacy(undefined, false)).toBe("idle");
  expect(tempoFromLegacy("active", true)).toBe("active");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
