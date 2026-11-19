// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy wykonawcy i akcji: przejmowanie terminów, komunikaty, polecenia bash w grupie procesów,
// limit czasu, blokady nakładania i pętla obiegu.

import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ToolError } from "../../../src/tools/tool.ts";
import { formatTime, tryLock } from "../../../src/tools/cron/index.ts";
import type { CronEvent } from "../../../src/tools/cron/index.ts";
import { MINUTE, NOW, alive, makeSession, waitUntil } from "./helpers.ts";
import type { Session } from "./helpers.ts";

/** Sesja bieżącego testu, usuwana po każdym teście. */
let session: Session;
afterEach(() => session?.dispose());

/** Czyta wpisy skrzynki sesji; brak pliku daje pustą listę. */
function inbox(): Array<Record<string, unknown>> {
  const path = session.service.store.inboxPath();
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8").split("\n").filter((line) => line !== "").map((line) => JSON.parse(line) as Record<string, unknown>);
}

/** Zwraca zdarzenia procesów z ujścia, opcjonalnie zawężone do stanu. */
function processEvents(state?: string): CronEvent[] {
  return session.sink.ofKind("process").filter((event) => state === undefined || event.state === state);
}

/** Tworzy zadanie z poleceniem, uruchamia je jednym obiegiem i zwraca PID procesu. */
async function startCommand(command: string, extra: Record<string, unknown> = {}): Promise<number> {
  session.service.jobs.create({ schedule: "every 1m", command, confirm_command: true, ...extra }, NOW);
  expect(session.service.scheduler.runOnce(NOW + 2 * MINUTE)).toBe(1);
  expect(await waitUntil(() => processEvents("running").length > 0)).toBe(true);
  return processEvents("running").at(-1)!.fields["pid"] as number;
}

describe("claiming and running due jobs", () => {
  test("It runs a message action only when due, appends to the inbox and advances counters and next_run.", () => {
    session = makeSession();
    session.service.jobs.create({ schedule: "every 1m", message: "przypomnienie" }, NOW);
    expect(session.service.scheduler.runOnce(NOW + 30_000)).toBe(0);
    const later = NOW + 2 * MINUTE;
    expect(session.service.scheduler.runOnce(later)).toBe(1);
    expect(inbox()[0]).toEqual({ ts: formatTime(later), source: "cron", job: "cron-1", text: "przypomnienie" });
    const job = session.service.store.snapshot()[0]!;
    expect([job.runs, job.state, job.last_run, job.next_run]).toEqual([1, "active", formatTime(later), formatTime(later + MINUTE)]);
    const event = processEvents().at(-1)!;
    expect([event.tool, event.state, event.fields["job"]]).toEqual(["CronRun", "ok", "cron-1"]);
    expect(event.fields["inbox"]).toBe(session.service.store.inboxPath());
  });

  test("It completes a job after max_runs and does not run it again.", () => {
    session = makeSession();
    session.service.jobs.create({ schedule: "every 1m", message: "x", max_runs: 2 }, NOW);
    session.service.scheduler.runOnce(NOW + 2 * MINUTE);
    session.service.scheduler.runOnce(NOW + 4 * MINUTE);
    expect(session.service.scheduler.runOnce(NOW + 6 * MINUTE)).toBe(0);
    const job = session.service.store.snapshot()[0]!;
    expect([job.state, job.runs]).toEqual(["completed", 2]);
    expect(inbox()).toHaveLength(2);
  });

  test("It marks an expired job as expired without running it.", () => {
    session = makeSession();
    session.service.jobs.create({ schedule: "every 1m", message: "x", expires: "90s" }, NOW);
    expect(session.service.scheduler.runOnce(NOW + 2 * MINUTE)).toBe(0);
    expect(session.service.store.snapshot()[0]!.state).toBe("expired");
  });

  test("It skips a run that is late beyond the grace period and only recomputes next_run.", () => {
    session = makeSession();
    session.service.jobs.create({ schedule: "every 1m", message: "x" }, NOW);
    const veryLate = NOW + 3 * 3600_000;
    expect(session.service.scheduler.runOnce(veryLate)).toBe(0);
    const job = session.service.store.snapshot()[0]!;
    expect(job.runs).toBe(0);
    expect(job.next_run).toBe(formatTime(veryLate + MINUTE));
  });

  test("It expires an invalid job with an audit entry and keeps running the others.", () => {
    session = makeSession();
    session.service.jobs.create({ schedule: "every 1m", message: "zły" }, NOW);
    session.service.jobs.create({ schedule: "every 1m", message: "dobry" }, NOW);
    session.service.store.transaction((document) => {
      document.jobs[0]!.schedule = "x";
    });
    expect(session.service.scheduler.runOnce(NOW + 2 * MINUTE)).toBe(1);
    expect(inbox().map((entry) => entry["text"])).toEqual(["dobry"]);
    expect(session.service.store.snapshot().map((job) => job.state)).toEqual(["expired", "active"]);
    expect(session.sink.audits.some((record) => record.event === "cron_invalid_job" && record["job"] === "cron-1")).toBe(true);
  });

  test("It does not claim the same moment twice.", () => {
    session = makeSession();
    session.service.jobs.create({ schedule: "every 1m", message: "x" }, NOW);
    expect(session.service.scheduler.claimDue(NOW + 2 * MINUTE)).toHaveLength(1);
    expect(session.service.scheduler.claimDue(NOW + 2 * MINUTE)).toHaveLength(0);
  });

  test("It releases run locks and propagates the error when the store write fails during claiming.", () => {
    session = makeSession();
    session.service.jobs.create({ schedule: "every 1m", command: "true", confirm_command: true }, NOW);
    const root = session.service.store.directory(true);
    Bun.spawnSync(["chmod", "0500", root]);
    try {
      expect(() => session.service.scheduler.claimDue(NOW + 2 * MINUTE)).toThrow();
    } finally {
      Bun.spawnSync(["chmod", "0770", root]);
    }
    const lock = session.service.actions.acquireRunLock("cron-1");
    expect(lock).not.toBeNull();
    lock!.release();
  });

  test("A failing action releases its lock, emits an error event and does not stop other jobs.", async () => {
    session = makeSession({}, () => {
      throw new ToolError("protected_path", "denied");
    });
    session.service.store.transaction((document) => {
      document.jobs.push({ id: "cron-1", name: "", schedule: "every 1m", action: { type: "bash", command: "true", timeout_s: 5, confirmed: true, cwd: "/x" }, state: "active", created: formatTime(NOW), next_run: formatTime(NOW + MINUTE), last_run: "", runs: 0, max_runs: null, expires: "" });
      document.seq = 1;
    });
    session.service.jobs.create({ schedule: "every 1m", message: "drugie" }, NOW);
    expect(session.service.scheduler.runOnce(NOW + 2 * MINUTE)).toBe(1);
    expect(inbox().map((entry) => entry["text"])).toEqual(["drugie"]);
    expect(processEvents().filter((event) => event.target === "cron-1").map((event) => event.state)).toEqual(["error"]);
    expect(session.sink.audits.some((record) => record.event === "cron_error" && record["job"] === "cron-1")).toBe(true);
    const released = session.service.actions.acquireRunLock("cron-1");
    expect(released).not.toBeNull();
    released!.release();
  });

  test("It rejects an unknown action kind.", () => {
    session = makeSession();
    const job = { id: "cron-9", name: "", schedule: "every 1m", action: { type: "agent" } as never, state: "active" as const, created: "", next_run: "", last_run: "", runs: 0, max_runs: null, expires: "" };
    expect(() => session.service.actions.execute({ job, lock: null }, NOW)).toThrow("Unknown action kind: agent.");
  });
});

describe("bash actions and process control", () => {
  test("It runs a command detached, writes the log with the exit marker, reports tail and exit code, stores last_exit.", async () => {
    session = makeSession();
    session.service.jobs.create({ schedule: "every 1m", command: "echo cron-test; exit 3", cwd: session.dir, confirm_command: true }, NOW);
    expect(session.service.scheduler.runOnce(NOW + 2 * MINUTE)).toBe(1);
    await session.service.actions.drain();
    const events = processEvents();
    expect(events[0]!.state).toBe("running");
    expect(events[0]!.message).toContain("echo cron-test");
    const final = processEvents("error")[0]!;
    expect(final.fields["exit_code"]).toBe(3);
    expect(final.fields["timed_out"]).toBe(false);
    expect((final.fields["tail"] as string[]).join("\n")).toContain("cron-test");
    expect((final.fields["tail"] as string[]).join("\n")).toContain("[end: code 3]");
    const logs = readdirSync(join(session.dir, "cron", "output"));
    expect(logs).toHaveLength(1);
    expect(statSync(join(session.dir, "cron", "output", logs[0]!)).mode & 0o077).toBe(0);
    expect(session.service.store.snapshot()[0]!.last_exit).toBe(3);
    expect(session.sink.audits.find((record) => record.event === "cron_run")).toMatchObject({ job: "cron-1", tool: "CronRun" });
    expect(String(session.sink.audits.find((record) => record.event === "cron_run")!["command_sha"])).toHaveLength(16);
  });

  test("It passes only host system variables from the session environment to the command.", async () => {
    session = makeSession({ HOME: "/tmp/cron-home", LC_TIME: "C", CRON_EXTRA: "extra", DANACO_TOOLS_CRON_TICK_S: "2" });
    const command = 'echo "home=[$HOME] lc=[$LC_TIME] extra=[$CRON_EXTRA] tick=[$DANACO_TOOLS_CRON_TICK_S]"';
    session.service.jobs.create({ schedule: "every 1m", command, confirm_command: true }, NOW);
    session.service.scheduler.runOnce(NOW + 2 * MINUTE);
    await session.service.actions.drain();
    const tail = (processEvents("ok").at(-1)!.fields["tail"] as string[]).join("\n");
    expect(tail).toContain("home=[/tmp/cron-home] lc=[C] extra=[] tick=[]");
  });

  test("It emits ok with exit code 0 for a successful command.", async () => {
    session = makeSession();
    session.service.jobs.create({ schedule: "every 1m", command: "true", confirm_command: true }, NOW);
    session.service.scheduler.runOnce(NOW + 2 * MINUTE);
    await session.service.actions.drain();
    expect(processEvents("ok")[0]!.fields["exit_code"]).toBe(0);
  });

  test("It kills the whole process group after the timeout and marks the run as timed out.", async () => {
    session = makeSession();
    const pid = await startCommand("sleep 60 & wait", { timeout_s: 1 });
    await session.service.actions.drain();
    const final = processEvents("error").at(-1)!;
    expect(final.fields["timed_out"]).toBe(true);
    expect(final.message).toContain("interrupted after 1 s");
    expect(await waitUntil(() => !alive(pid))).toBe(true);
    const log = processEvents("running")[0]!.fields["log"] as string;
    expect(readFileSync(log, "utf8")).toContain("[interrupted: time limit of 1 s exceeded]");
    expect(session.service.store.snapshot()[0]!.last_exit).not.toBe(0);
  });

  test("It skips an overlapping run without consuming a run and advances next_run.", async () => {
    session = makeSession();
    await startCommand("sleep 30");
    const later = NOW + 3 * MINUTE;
    expect(session.service.scheduler.runOnce(later)).toBe(0);
    const job = session.service.store.snapshot()[0]!;
    expect(job.runs).toBe(1);
    expect(job.next_run).toBe(formatTime(later + MINUTE));
    expect(session.sink.audits.some((record) => record.event === "cron_skip_overlap")).toBe(true);
    expect(session.service.actions.terminateAll()).toBe(1);
    await session.service.actions.drain();
  });

  test("Deleting a job kills its running process group.", async () => {
    session = makeSession();
    const pid = await startCommand("sleep 60 & wait");
    session.service.jobs.delete("cron-1");
    expect(await waitUntil(() => !alive(pid))).toBe(true);
    await session.service.actions.drain();
  });

  test("The terminateAll call stops every running group and reports the count.", async () => {
    session = makeSession();
    const first = await startCommand("sleep 60 & wait");
    session.service.jobs.create({ schedule: "every 1m", command: "sleep 60 & wait", confirm_command: true }, NOW);
    session.service.scheduler.runOnce(NOW + 2 * MINUTE + 1000);
    expect(await waitUntil(() => session.service.actions.runningCount === 2)).toBe(true);
    expect(session.service.actions.terminateAll()).toBe(2);
    expect(await waitUntil(() => !alive(first))).toBe(true);
    await session.service.actions.drain();
  });

  test("It re-checks cwd at run time and releases the lock when the guard denies.", async () => {
    let calls = 0;
    session = makeSession({}, (_op, path) => {
      calls += 1;
      if (calls > 1) throw new ToolError("protected_path", "denied");
      return path;
    });
    session.service.jobs.create({ schedule: "every 1m", command: "true", cwd: session.dir, confirm_command: true }, NOW);
    expect(session.service.scheduler.runOnce(NOW + 2 * MINUTE)).toBe(0);
    expect(processEvents().map((event) => event.state)).toEqual(["error"]);
    const released = session.service.actions.acquireRunLock("cron-1");
    expect(released).not.toBeNull();
    released!.release();
  });

  test("It closes the run with code -1 and releases the lock when the process does not start.", async () => {
    let calls = 0;
    session = makeSession({}, (_op, path) => {
      calls += 1;
      return calls > 1 ? join(path, "missing-directory") : path;
    });
    session.service.jobs.create({ schedule: "every 1m", command: "true", cwd: session.dir, confirm_command: true }, NOW);
    expect(session.service.scheduler.runOnce(NOW + 2 * MINUTE)).toBe(1);
    await session.service.actions.drain();
    const final = processEvents("error").at(-1)!;
    expect(final.fields["exit_code"]).toBe(-1);
    expect(final.fields["timed_out"]).toBe(false);
    expect((final.fields["tail"] as string[]).join("\n")).toContain("[start failed: ENOENT]");
    expect(session.service.store.snapshot()[0]!.last_exit).toBe(-1);
    expect(session.service.actions.runningCount).toBe(0);
    const released = session.service.actions.acquireRunLock("cron-1");
    expect(released).not.toBeNull();
    released!.release();
  });

  test("It prunes old logs keeping the newest per job and ignores removal failures, tail of a missing file is empty.", () => {
    session = makeSession();
    const directory = session.service.actions.outputDirectory();
    for (let index = 0; index < 15; index++) writeFileSync(join(directory, "cron-1-2026010" + (index % 10) + "-0000" + String(index).padStart(2, "0") + ".log"), "");
    writeFileSync(join(directory, "cron-2-20260101-000000.log"), "");
    session.service.actions.pruneLogs(directory, "cron-1");
    expect(readdirSync(directory).filter((name) => name.startsWith("cron-1-"))).toHaveLength(10);
    expect(readdirSync(directory)).toHaveLength(11);
    expect(session.service.actions.tail(join(session.dir, "missing.log"))).toEqual([]);
    writeFileSync(join(directory, "t.log"), "a\n\nTOKEN=Bearer abcdefghijklmnopqrstuvwxyz0123456789\n" + "b".repeat(300) + "\nc\nd\ne\nf\n");
    const tail = session.service.actions.tail(join(directory, "t.log"));
    expect(tail).toHaveLength(5);
    expect(tail[0]!.length).toBe(200);
    expect(tail).toEqual([tail[0]!, "c", "d", "e", "f"]);
  });

  test("Run locks are exclusive between holders and reusable after release.", () => {
    session = makeSession();
    const first = session.service.actions.acquireRunLock("cron-7");
    expect(first).not.toBeNull();
    expect(session.service.actions.acquireRunLock("cron-7")).toBeNull();
    first!.release();
    const second = session.service.actions.acquireRunLock("cron-7");
    expect(second).not.toBeNull();
    second!.release();
  });
});

describe("scheduler loop", () => {
  test("It reads the tick from settings with a floor of 0.05 and a default of 1.", () => {
    session = makeSession({ DANACO_TOOLS_CRON_TICK_S: "0.2" });
    expect(session.service.scheduler.tickSeconds()).toBe(0.2);
    session.dispose();
    session = makeSession({ DANACO_TOOLS_CRON_TICK_S: "abc" });
    expect(session.service.scheduler.tickSeconds()).toBe(1);
    session.dispose();
    session = makeSession({ DANACO_TOOLS_CRON_TICK_S: "0.001" });
    expect(session.service.scheduler.tickSeconds()).toBe(0.05);
  });

  test("The start call registers the exit handler once, a second start returns false and stop unregisters.", () => {
    session = makeSession();
    const before = process.listenerCount("exit");
    expect(session.service.scheduler.start()).toBe(true);
    expect(session.service.scheduler.start()).toBe(false);
    expect(session.service.scheduler.exitHandlerRegistered).toBe(true);
    expect(process.listenerCount("exit")).toBe(before + 1);
    session.service.scheduler.stop();
    expect(session.service.scheduler.running).toBe(false);
    expect(process.listenerCount("exit")).toBe(before);
  });

  test("The loop runs due jobs on its own and survives an exception in one tick.", async () => {
    session = makeSession({ DANACO_TOOLS_CRON_TICK_S: "0.05", DANACO_TOOLS_CRON_LOCK_WAIT_MS: "0" });
    session.service.jobs.create({ schedule: "every 30s", message: "z wątku" }, NOW);
    const held = tryLock(join(session.service.store.directory(true), "jobs.lock"));
    session.clock.set(NOW + MINUTE);
    expect(session.service.scheduler.start()).toBe(true);
    expect(await waitUntil(() => session.sink.audits.some((record) => record.event === "cron_loop_error"))).toBe(true);
    held!.release();
    expect(await waitUntil(() => inbox().length > 0)).toBe(true);
    session.service.scheduler.stop();
    expect(inbox()[0]!["text"]).toBe("z wątku");
  });
});
