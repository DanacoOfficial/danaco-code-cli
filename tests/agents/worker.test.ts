// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy cyklu życia workera w tle: spawn, attach, stop, kill, respawn oraz usuwanie rekordu.

import { expect, test } from "bun:test";
import { WorkerManager } from "../../src/agents/worker.ts";
import type { WorkerProcessPort } from "../../src/agents/worker.ts";
import type { Clock } from "../../src/shared/index.ts";

const fixedClock: Clock = { now: () => 7, monotonicNow: () => 7, setTimeout: () => () => {} };

function fakePort(): WorkerProcessPort & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    spawn: (_spec, epoch) => {
      calls.push("spawn:" + epoch);
      return 100 + epoch;
    },
    attach: () => calls.push("attach"),
    signalStop: () => calls.push("stop"),
    signalKill: () => calls.push("kill"),
  };
}

test("spawn starts a worker in the running state with a pid and epoch one", () => {
  const port = fakePort();
  const manager = new WorkerManager({ port, clock: fixedClock });
  const status = manager.spawn({ id: "bg-a-0123abcd", atExit: "kill" });
  expect(status.state).toBe("running");
  expect(status.pid).toBe(101);
  expect(status.epoch).toBe(1);
  expect(status.atExit).toBe("kill");
});

test("attach returns a live worker and returns undefined for an unknown worker", () => {
  const port = fakePort();
  const manager = new WorkerManager({ port, clock: fixedClock });
  manager.spawn({ id: "bg-a-0123abcd", atExit: "detach" });
  expect(manager.attach("bg-a-0123abcd")?.state).toBe("running");
  expect(manager.attach("bg-missing")).toBeUndefined();
});

test("stop moves a worker to stopping and markStopped finishes it as stopped", () => {
  const port = fakePort();
  const manager = new WorkerManager({ port, clock: fixedClock });
  manager.spawn({ id: "bg-a-0123abcd", atExit: "kill" });
  expect(manager.stop("bg-a-0123abcd")?.state).toBe("stopping");
  expect(manager.markStopped("bg-a-0123abcd")?.state).toBe("stopped");
  expect(port.calls).toContain("stop");
});

test("kill moves a live worker to killed and signals the process", () => {
  const port = fakePort();
  const manager = new WorkerManager({ port, clock: fixedClock });
  manager.spawn({ id: "bg-a-0123abcd", atExit: "kill" });
  expect(manager.kill("bg-a-0123abcd")?.state).toBe("killed");
  expect(port.calls).toContain("kill");
});

test("respawn restarts a killed worker in the running state with a higher epoch", () => {
  const port = fakePort();
  const manager = new WorkerManager({ port, clock: fixedClock });
  manager.spawn({ id: "bg-a-0123abcd", atExit: "kill" });
  manager.kill("bg-a-0123abcd");
  const result = manager.respawn("bg-a-0123abcd");
  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.value.state).toBe("running");
    expect(result.value.epoch).toBe(2);
    expect(result.value.pid).toBe(102);
  }
});

test("respawn fails for a running worker and remove refuses a live worker", () => {
  const port = fakePort();
  const manager = new WorkerManager({ port, clock: fixedClock });
  manager.spawn({ id: "bg-a-0123abcd", atExit: "kill" });
  expect(manager.respawn("bg-a-0123abcd").ok).toBe(false);
  expect(manager.remove("bg-a-0123abcd")).toBe(false);
  manager.kill("bg-a-0123abcd");
  expect(manager.remove("bg-a-0123abcd")).toBe(true);
});
