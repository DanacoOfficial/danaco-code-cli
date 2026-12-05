// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/agents/worker-handle.test.ts
// Responsibility:   Testy uchwytu procesu roboczego na portach udawanych: uruchomienie, wyjście procesu, ponowne uruchamianie, zakończenie sygnałem, odpowiedzi, wycofanie, przejęcie i wpis do rejestru.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { JobWorker } from "@danaco-code-cli/engine/agents/worker-handle.ts";
import type { JobState } from "@danaco-code-cli/engine/agents/job-state.ts";
import type { WorkerRecord } from "@danaco-code-cli/engine/agents/roster.ts";
import { createHarness, sampleDispatch, settleMicrotasks } from "./worker-fakes.ts";
import type { Harness } from "./worker-fakes.ts";

function workingJob(harness: Harness, partial: Partial<JobState> = {}): JobState {
  return {
    state: "working",
    detail: "",
    tempo: "active",
    template: "bg",
    respawnFlags: [],
    intent: "task",
    sessionId: "session-1",
    cwd: "/work",
    backend: "daemon",
    createdAt: new Date(harness.clock.now()).toISOString(),
    updatedAt: new Date(harness.clock.now()).toISOString(),
    firstTerminalAt: null,
    inFlight: { tasks: 0, queued: 0, kinds: [] },
    ...partial,
  };
}

async function started(harness: Harness): Promise<JobWorker> {
  const worker = JobWorker.spawn(sampleDispatch(), harness.deps);
  await settleMicrotasks();
  return worker;
}

test("a cold start spawns the terminal with the dispatch arguments and runs", async () => {
  const harness = createHarness();
  const worker = await started(harness);
  expect(harness.spawned).toEqual([
    { command: "danaco-code", args: ["--print", "hello"], cwd: "/work" },
  ]);
  expect(worker.record.pid).toBe(4000);
  expect(worker.record.state).toBe("running");
  expect(worker.record.attempt).toBe(1);
  expect(worker.getPhase().kind).toBe("running");
  expect(harness.store.directories).toEqual(["create"]);
});

test("the worker becomes ready when the rendezvous connects", async () => {
  const harness = createHarness();
  const worker = await started(harness);
  expect(worker.isBooting).toBe(true);
  harness.rendezvous.handlers?.onConnect();
  expect(worker.isBooting).toBe(false);
  expect(harness.rendezvous.sent.at(-1)).toEqual({ type: "attacher-caps", caps: null });
});

test("terminal output is kept in the tail and forwarded to subscribers", async () => {
  const harness = createHarness();
  const worker = await started(harness);
  const received: string[] = [];
  worker.onStream.subscribe((chunk) => received.push(chunk));
  harness.terminals[0]?.emitData("one");
  harness.terminals[0]?.emitData("two");
  expect(received).toEqual(["one", "two"]);
  expect(worker.tail(1)).toEqual(["two"]);
  expect(worker.tail(0)).toEqual([]);
});

test("a clean exit settles the worker as done exactly once", async () => {
  const harness = createHarness();
  const worker = await started(harness);
  const outcomes: string[] = [];
  worker.onSettle.subscribe((outcome) => outcomes.push(outcome));
  harness.terminals[0]?.emitExit({ exitCode: 0 });
  harness.terminals[0]?.emitExit({ exitCode: 0 });
  expect(worker.record.outcome).toBe("done");
  expect(worker.record.tempo).toBe("idle");
  expect(outcomes).toEqual(["done"]);
});

test("a crash after a stable run respawns after the backoff", async () => {
  const harness = createHarness();
  const worker = await started(harness);
  harness.rendezvous.handlers?.onConnect();
  harness.clock.advance(400000);
  harness.terminals[0]?.emitExit({ exitCode: 1 });
  expect(worker.record.state).toBe("crashed");
  expect(worker.record.detail).toBe("exit 1; respawning");
  expect(worker.record.pid).toBe(0);
  expect(worker.getPhase().kind).toBe("spawning");
  harness.clock.advance(10000);
  await settleMicrotasks();
  expect(harness.spawned.length).toBe(2);
  expect(worker.record.state).toBe("resuming");
  expect(worker.record.attempt).toBe(2);
});

test("three fast crashes in a row settle the worker as crashed", async () => {
  const harness = createHarness();
  const worker = await started(harness);
  for (let crash = 0; crash < 3; crash++) {
    harness.rendezvous.handlers?.onConnect();
    harness.terminals[crash]?.emitExit({ exitCode: 1 });
    harness.clock.advance(10000);
    await settleMicrotasks();
  }
  expect(worker.record.outcome).toBe("crashed");
  expect(worker.record.detail).toContain("within 5s of spawn ×3");
});

test("killing a worker signals the terminal and settles after exit", async () => {
  const harness = createHarness();
  const worker = await started(harness);
  worker.kill("SIGTERM", "killed");
  expect(harness.terminals[0]?.signals).toEqual(["SIGTERM"]);
  expect(worker.isKilling).toBe(true);
  harness.terminals[0]?.emitExit({ exitCode: 143, signal: "SIGTERM" });
  expect(worker.record.outcome).toBe("killed");
});

test("a failed kill reason settles the worker as failed", async () => {
  const harness = createHarness();
  const worker = await started(harness);
  worker.kill("SIGKILL", "failed", "host died");
  expect(worker.record.detail).toBe("host died");
  harness.terminals[0]?.emitExit({ exitCode: 137, signal: "SIGKILL" });
  expect(worker.record.outcome).toBe("failed");
});

test("a missing working directory at spawn settles with the directory message", async () => {
  const harness = createHarness({ directoryExists: async () => false });
  harness.failNextSpawn.error = Object.assign(new Error("spawn failed"), { code: "ENOENT" });
  const worker = await started(harness);
  expect(worker.record.outcome).toBe("crashed");
  expect(worker.record.detail).toBe(
    "working directory no longer exists or is not accessible: /work",
  );
});

test("an unknown spawn error schedules a respawn instead of settling", async () => {
  const harness = createHarness();
  harness.failNextSpawn.error = new Error("transient");
  const worker = await started(harness);
  expect(worker.record.outcome).toBeUndefined();
  expect(worker.record.detail).toBe("transient; respawning");
});

test("a reply goes to the rendezvous queue and is refused when it is not connected", async () => {
  const harness = createHarness();
  const worker = await started(harness);
  expect(await worker.reply("hello", { nextTurn: true })).toBe(true);
  expect(harness.rendezvous.sent.at(-1)).toEqual({ type: "reply", text: "hello", nextTurn: true });
  harness.rendezvous.connected = false;
  expect(await worker.reply("again")).toBe(false);
});

test("a reply to a non queue-only worker is pasted into the terminal", async () => {
  const harness = createHarness();
  harness.deps.config = { ...harness.deps.config, REPLY_QUEUE_ONLY: false };
  const worker = await started(harness);
  harness.store.job = workingJob(harness);
  expect(await worker.reply("hi")).toBe(true);
  await settleMicrotasks();
  harness.clock.advance(10);
  await settleMicrotasks();
  expect(harness.terminals[0]?.written).toEqual(["\u001b[200~hi\u001b[201~", "\r"]);
});

test("a settled and idle worker is retired gently and asked to shut down", async () => {
  const harness = createHarness();
  const worker = await started(harness);
  harness.store.job = workingJob(harness, {
    state: "done",
    tempo: "idle",
    updatedAt: new Date(harness.clock.now() - 50000).toISOString(),
  });
  const decision = await worker.retireIfSettled(10000);
  expect(decision.retired).toBe(true);
  expect(worker.isRetiring).toBe(true);
  expect(harness.rendezvous.sent.at(-1)).toEqual({ type: "shutdown" });
});

test("a worker with recent user input is not retired", async () => {
  const harness = createHarness();
  const worker = await started(harness);
  worker.noteActivity();
  const decision = await worker.retireIfSettled(10000);
  expect(decision).toEqual({ retired: false, reason: "recent-input" });
});

test("the roster entry carries the process, sockets, tokens and a capped dispatch", async () => {
  const harness = createHarness();
  const worker = await started(harness);
  const entry = worker.rosterEntry();
  expect(entry.pid).toBe(4000);
  expect(entry.attempt).toBe(1);
  expect(entry.rendezvousSock).toBe("/socks/abcd1234.rv");
  expect(entry.ptySock).toBe("/socks/abcd1234.pty");
  expect(entry.rvAuth).toBe("token-0");
  expect(entry.ptyAuth).toBe("token-1");
  expect(entry.dispatch.short).toBe("abcd1234");
  expect(entry.pendingRespawn).toBeUndefined();
});

function rosterWorker(partial: Partial<WorkerRecord> = {}): WorkerRecord {
  return {
    pid: 5000,
    sessionId: "session-1",
    rendezvousSock: "/socks/abcd1234.rv",
    startedAt: 1,
    attempt: 2,
    cwd: "/work",
    dispatch: sampleDispatch(),
    procStart: "123",
    ...partial,
  };
}

test("adopting a live worker restores its record and marks it legacy", async () => {
  const harness = createHarness();
  harness.process.startTimes.set(5000, "123");
  const worker = await JobWorker.adopt(rosterWorker(), harness.deps);
  expect(worker).not.toBeNull();
  expect(worker?.record.state).toBe("adopted");
  expect(worker?.record.detail).toBe("adopted from previous supervisor");
  expect(worker?.record.legacy).toBe(true);
  expect(worker?.rosterEntry().ptySock).toBeUndefined();
  expect(worker?.rosterEntry().attempt).toBe(2);
});

test("adoption is refused for a dead process and for a recycled pid", async () => {
  const harness = createHarness();
  harness.process.dead.add(5000);
  expect(await JobWorker.adopt(rosterWorker(), harness.deps)).toBeNull();
  const recycled = createHarness();
  recycled.process.startTimes.set(5000, "999");
  expect(await JobWorker.adopt(rosterWorker(), recycled.deps)).toBeNull();
});

test("an adopted worker whose pid disappears settles as crashed on the next poll", async () => {
  const harness = createHarness();
  harness.process.startTimes.set(5000, "123");
  const worker = await JobWorker.adopt(rosterWorker(), harness.deps);
  harness.process.dead.add(5000);
  harness.clock.advance(5000);
  await settleMicrotasks();
  expect(worker?.record.outcome).toBe("crashed");
});

test("a stale-version idle worker is refused while attached and upgraded once free", async () => {
  const harness = createHarness();
  const worker = await started(harness);
  worker.record.cliVersion = "0.9.0";
  harness.store.job = workingJob(harness, { state: "working", tempo: "idle" });
  worker.attachers.set("client", { cols: 80, rows: 24 });
  expect(await worker.respawnIfIdleStale()).toEqual({ respawned: false, reason: "attached" });
  worker.attachers.clear();
  expect(await worker.respawnIfIdleStale()).toEqual({ respawned: true });
  expect(worker.isUpgrading).toBe(true);
  expect(worker.rosterEntry().pendingRespawn).toBe("upgrade");
});

test("a second crash before the worker is ready settles as an exit before init", async () => {
  const harness = createHarness();
  const worker = await started(harness);
  harness.terminals[0]?.emitExit({ exitCode: 1 });
  harness.clock.advance(10000);
  await settleMicrotasks();
  harness.terminals[1]?.emitExit({ exitCode: 1 });
  expect(worker.record.outcome).toBe("crashed");
  expect(worker.record.detail).toBe("exit 1 before init");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
