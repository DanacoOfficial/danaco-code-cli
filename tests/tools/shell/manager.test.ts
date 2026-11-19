// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy menedżera zadań: start, limit liczby zadań, limit czasu, zatrzymanie grupy procesów,
// zadania zewnętrzne i czekanie na wiersz wyjścia.

import { expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { systemClock } from "../../../src/shared/index.ts";
import { JobLimit, JobManager, JobNotFound } from "../../../src/tools/shell/manager.ts";
import { runnerMain } from "../../../src/tools/shell/runner.ts";
import { readShellSettings } from "../../../src/tools/shell/settings.ts";
import { openDescriptors, tempDir, waitUntil } from "./helpers.ts";

/** Polecenie czekające bez słowa zakazanego na pierwszym planie. */
const PY = "python3 -c 'import time; time.sleep(30)'";

/** Buduje menedżera zadań z osobnym katalogiem. */
function manager(name: string, extra: Record<string, string> = {}): JobManager {
  const root = tempDir("manager-" + name);
  const settings = readShellSettings({ DANACO_TOOLS_SHELL_JOBS_DIR: path.join(root, "jobs"), ...extra });
  const mgr = new JobManager(path.join(root, "jobs"), "sess one", settings, systemClock);
  mgr.ensureDirs();
  return mgr;
}

/** Środowisko procesów potomnych w teście. */
const env = { PATH: process.env["PATH"] ?? "/usr/bin:/bin", HOME: process.env["HOME"] ?? "/tmp" };

test("a foreground job writes its files, ids increase and the state comes from result.json", async () => {
  const mgr = manager("files");
  expect(mgr.sessionDir.endsWith("sess_one")).toBe(true);
  const first = mgr.start("echo out; echo err >&2; exit 3", { cwd: mgr.sessionDir, env });
  const second = mgr.start("true", { cwd: mgr.sessionDir, env });
  expect([first.jobId, second.jobId]).toEqual(["job-1", "job-2"]);
  await mgr.waitDone(first, 10000);
  await mgr.waitDone(second, 10000);
  expect(first.state).toBe("failed");
  expect(first.exitCode).toBe(3);
  expect(fs.readFileSync(first.stdoutPath, "utf-8")).toBe("out\n");
  expect(fs.readFileSync(first.stderrPath, "utf-8")).toBe("err\n");
  expect(second.state).toBe("done");
  expect(fs.existsSync(path.join(first.directory, "pgid"))).toBe(true);
  expect(mgr.get("job-1").exitCode).toBe(3);
  expect(() => mgr.get("job-x")).toThrow(JobNotFound);
  expect(() => mgr.get("job-99")).toThrow(JobNotFound);
});

test("death by signal reports the signal name and a shell style code, merge_stderr keeps event order and stdin reaches the command", async () => {
  const mgr = manager("signal");
  const killed = mgr.start("kill -KILL $$", { cwd: mgr.sessionDir, env });
  await mgr.waitDone(killed, 10000);
  expect(killed.exitCode).toBe(137);
  expect(killed.signalName).toBe("KILL");
  const merged = mgr.start("echo a; echo b >&2; echo c", { cwd: mgr.sessionDir, env, merge_stderr: true });
  await mgr.waitDone(merged, 10000);
  expect(fs.readFileSync(merged.stdoutPath, "utf-8")).toBe("a\nb\nc\n");
  expect(merged.stderrPath).toBe(merged.stdoutPath);
  const fed = mgr.start("read -r a; read -r b; echo \"$b-$a\"", { cwd: mgr.sessionDir, env, stdin_text: "x\ny\n" });
  await mgr.waitDone(fed, 10000);
  expect(fs.readFileSync(fed.stdoutPath, "utf-8")).toBe("y-x\n");
  expect(fed.meta.stdin_path).toBe(path.join(fed.directory, "stdin.txt"));
});

test("the environment is exactly the given one, cwd is used and a missing cwd yields a runner failure with code 127", async () => {
  const mgr = manager("env");
  const job = mgr.start("echo \"$ONLY-$HOME\"; pwd", { cwd: "/tmp", env: { ONLY: "yes", HOME: "/h", PATH: env.PATH } });
  await mgr.waitDone(job, 10000);
  expect(fs.readFileSync(job.stdoutPath, "utf-8")).toBe("yes-/h\n/tmp\n");
  const bad = mgr.start("true", { cwd: "/nonexistent/dir", env });
  await mgr.waitDone(bad, 10000);
  expect(bad.exitCode).toBe(127);
  expect(bad.runnerError).not.toBe("");
  expect(bad.state).toBe("failed");
});

test("resource limits and nice are applied through the ulimit wrapper and the progress file yields a percentage", async () => {
  const mgr = manager("limits");
  const nice = mgr.start("nice", { cwd: mgr.sessionDir, env, limits: { nice: 7 } });
  await mgr.waitDone(nice, 10000);
  expect(fs.readFileSync(nice.stdoutPath, "utf-8").trim()).toBe("7");
  const memory = mgr.start("python3 -c 'x = bytearray(400 * 1024 * 1024)'", { cwd: mgr.sessionDir, env, limits: { max_mem_mb: 200 } });
  await mgr.waitDone(memory, 20000);
  expect(memory.exitCode).not.toBe(0);
  const progress = mgr.start('echo "step 42%" > "$DANACO_TOOLS_SHELL_JOB_PROGRESS"; echo 7%', { cwd: mgr.sessionDir, env, progress_regex: "(\\d+)%" });
  await mgr.waitDone(progress, 10000);
  expect(fs.readFileSync(progress.progressPath, "utf-8")).toBe("step 42%\n");
  expect(progress.progressPercent(200, 16384)).toBe(7);
});

test("timeout kills the whole process group and reports 124, escalating to KILL for a command ignoring TERM", async () => {
  const mgr = manager("timeout", { DANACO_TOOLS_SHELL_TERM_GRACE_S: "1" });
  const job = mgr.start("trap '' TERM; " + PY + " & " + PY, { cwd: mgr.sessionDir, env, timeout_s: 1 });
  await mgr.waitDone(job, 20000);
  expect(job.exitCode).toBe(124);
  expect(job.timedOut).toBe(true);
  expect(job.state).toBe("failed");
}, 30000);

test("stop writes the stop file, kills the group, marks the job stopped, escalates after grace and is harmless on a finished job", async () => {
  const mgr = manager("stop");
  const job = mgr.start("trap '' TERM; " + PY, { cwd: mgr.sessionDir, env, background: true });
  await waitUntil(() => fs.existsSync(path.join(job.directory, "pgid")));
  await mgr.stop(job, "TERM", 0.5);
  expect(job.state).toBe("stopped");
  expect(fs.readFileSync(path.join(job.directory, "stop"), "utf-8")).toBe("TERM");
  const again = await mgr.stop(job);
  expect(again.state).toBe("stopped");
  const daemon = mgr.start("(sleep 5 &) ; echo started", { cwd: mgr.sessionDir, env });
  await mgr.waitDone(daemon, 10000);
  expect(daemon.state).toBe("done");
}, 20000);

test("JOBS_MAX limits running background jobs only, reserved jobs count, listing keeps order and lost runners are reported", async () => {
  const mgr = manager("limit", { DANACO_TOOLS_SHELL_JOBS_MAX: "2" });
  const a = mgr.start(PY, { cwd: mgr.sessionDir, env, background: true });
  const b = mgr.start(PY, { cwd: mgr.sessionDir, env, background: true });
  expect(() => mgr.start("true", { cwd: mgr.sessionDir, env, background: true })).toThrow(JobLimit);
  const fg = mgr.start("true", { cwd: mgr.sessionDir, env });
  await mgr.waitDone(fg, 10000);
  expect(mgr.listJobs(true).map((job) => job.jobId)).toEqual([a.jobId, b.jobId]);
  expect(mgr.listJobs().length).toBe(3);
  await mgr.stop(a, "KILL", 1);
  await mgr.stop(b, "KILL", 1);
  const ok = mgr.start("true", { cwd: mgr.sessionDir, env, background: true });
  await mgr.waitDone(ok, 10000);
  const lost = mgr.beginExternal("ghost", 999999, { cwd: mgr.sessionDir, env });
  expect(mgr.get(lost.jobId).state).toBe("lost");
  expect(mgr.displayState(mgr.get(lost.jobId))).toBe("FAIL");
}, 20000);

test("display state reports STALL after idle time and purge removes only finished jobs old enough", async () => {
  const mgr = manager("stall", { DANACO_TOOLS_SHELL_JOBS_STALL_S: "1" });
  const running = mgr.start(PY, { cwd: mgr.sessionDir, env, background: true });
  const done = mgr.start("true", { cwd: mgr.sessionDir, env, background: true });
  await mgr.waitDone(done, 10000);
  await waitUntil(() => mgr.displayState(running) === "STALL", 5000);
  expect(mgr.purge(3600)).toBe(0);
  expect(mgr.purge(0)).toBe(1);
  expect(fs.existsSync(done.directory)).toBe(false);
  expect(fs.existsSync(running.directory)).toBe(true);
  await mgr.stop(running, "KILL", 1);
}, 20000);

test("pruneOld removes finished jobs and stale shell snapshots older than keep days but keeps the current session directory", async () => {
  const mgr = manager("prune", { DANACO_TOOLS_SHELL_JOBS_KEEP_DAYS: "1" });
  const old = mgr.start("true", { cwd: mgr.sessionDir, env });
  await mgr.waitDone(old, 10000);
  const past = new Date(Date.now() - 3 * 86400 * 1000);
  fs.utimesSync(path.join(old.directory, "meta.json"), past, past);
  const result = JSON.parse(fs.readFileSync(path.join(old.directory, "result.json"), "utf-8")) as Record<string, unknown>;
  result["ended"] = past.getTime();
  fs.writeFileSync(path.join(old.directory, "result.json"), JSON.stringify(result));
  const shells = path.join(mgr.sessionDir, "shells", "stale");
  fs.mkdirSync(shells, { recursive: true });
  fs.writeFileSync(path.join(shells, "state.sh"), "x");
  fs.utimesSync(path.join(shells, "state.sh"), past, past);
  fs.utimesSync(shells, past, past);
  const other = path.join(mgr.jobsDir, "other");
  fs.mkdirSync(other);
  expect(mgr.pruneOld()).toBe(1);
  expect(fs.existsSync(old.directory)).toBe(false);
  expect(fs.existsSync(shells)).toBe(false);
  expect(fs.existsSync(other)).toBe(false);
  expect(fs.existsSync(mgr.sessionDir)).toBe(true);
  const disabled = manager("prune-off", { DANACO_TOOLS_SHELL_JOBS_KEEP_DAYS: "0" });
  expect(disabled.pruneOld()).toBe(0);
});

test("waitEvent returns the match offsets before the job ends, wakes on new complete output and ignores blank output", async () => {
  const mgr = manager("wait");
  const job = mgr.start("echo first; sleep 0.5; echo MARK here; sleep 0.3; echo tail; sleep 0.5; printf '\\n\\n'; sleep 2", { cwd: mgr.sessionDir, env, background: true });
  const start = Date.now();
  const offsets = await mgr.waitEvent(job, [0, 0], 5000, "any", /MARK/);
  expect(Date.now() - start).toBeLessThan(4000);
  expect(offsets[0]).toBe("first\n".length);
  expect(job.finished).toBe(false);
  const output = await mgr.waitEvent(job, [0, 0], 3000, "output", null);
  expect(output).toEqual([0, 0]);
  const none = await mgr.waitEvent(job, [fs.statSync(job.stdoutPath).size, 0], 300, "output", null);
  expect(none[0]).toBeGreaterThan(0);
  const any = await mgr.waitAny([job], 100);
  expect(any).toBeNull();
  await mgr.stop(job, "KILL", 1);
  expect((await mgr.waitAny([job], 1000))?.jobId).toBe(job.jobId);
}, 20000);

test("a runner that cannot start reports the reason instead of hanging and concurrent starts get unique ids", async () => {
  const mgr = manager("spawn");
  const original = process.execPath;
  Object.defineProperty(process, "execPath", { value: "/nonexistent/bun", configurable: true });
  let job;
  try {
    job = mgr.start("true", { cwd: mgr.sessionDir, env });
  } finally {
    Object.defineProperty(process, "execPath", { value: original, configurable: true });
  }
  await mgr.waitDone(job, 10000);
  expect(job.exitCode).toBe(127);
  expect(job.runnerError).toContain("ENOENT");
  const ids = new Set([mgr.start("true", { cwd: mgr.sessionDir, env }), mgr.start("true", { cwd: mgr.sessionDir, env })].map((item) => item.jobId));
  expect(ids.size).toBe(2);
});

test("a start rejected by the process launcher releases the runner log descriptor", () => {
  const mgr = manager("log-handle");
  const before = openDescriptors();
  for (let attempt = 0; attempt < 3; attempt++) expect(() => mgr.start("true", { cwd: mgr.sessionDir, env: { ...env, BROKEN: "a\0b" } })).toThrow();
  expect(openDescriptors()).toBe(before);
});

test("the runner releases the output descriptors when the input file cannot be opened", async () => {
  const directory = tempDir("runner-handle");
  const spec = { argv: [], script: "true", cwd: "", timeout_s: 0, stdout: path.join(directory, "out.txt"), stderr: path.join(directory, "err.txt"), merge: false, stdin: path.join(directory, "missing-input"), limits: {}, term_grace_s: 5 };
  fs.writeFileSync(path.join(directory, "spec.json"), JSON.stringify(spec));
  const before = openDescriptors();
  expect(await runnerMain(directory)).toBe(0);
  expect(openDescriptors()).toBe(before);
  const result = JSON.parse(fs.readFileSync(path.join(directory, "result.json"), "utf-8")) as { exitCode: number; runnerError: string };
  expect(result.exitCode).toBe(127);
  expect(result.runnerError).toContain("ENOENT");
});
