// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy trwałej powłoki bash: stan między poleceniami, migawka stanu, zajętość i pula powłok.

import { expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { systemClock } from "../../../src/shared/index.ts";
import { JobManager } from "../../../src/tools/shell/manager.ts";
import { SessionBusy, SessionPool, ShellSession, shellQuote } from "../../../src/tools/shell/session.ts";
import { readShellSettings } from "../../../src/tools/shell/settings.ts";
import { tempDir } from "./helpers.ts";

/** Środowisko procesów potomnych w teście. */
const env = { PATH: process.env["PATH"] ?? "/usr/bin:/bin", HOME: process.env["HOME"] ?? "/tmp", LANG: "C.UTF-8" };

/** Buduje menedżera zadań i pulę powłok w osobnym katalogu. */
function setup(name: string): { mgr: JobManager; pool: SessionPool; root: string } {
  const root = tempDir("session-" + name);
  const settings = readShellSettings({ DANACO_TOOLS_SHELL_JOBS_DIR: path.join(root, "jobs") });
  const mgr = new JobManager(path.join(root, "jobs"), "s", settings, systemClock);
  mgr.ensureDirs();
  return { mgr, pool: new SessionPool(mgr.sessionDir, systemClock), root };
}

/** Wykonuje polecenie w powłoce i zwraca kod wyjścia z wyjściem. */
async function runCommand(mgr: JobManager, shell: ShellSession, command: string, options: Record<string, unknown> = {}): Promise<[number, string]> {
  const job = mgr.beginExternal(command, shell.pid, { cwd: "/tmp", env: {}, ...options });
  await shell.acquire(1000);
  const code = await new Promise<number>((resolve) => {
    shell.run(job, {
      onDone: (value) => {
        shell.release();
        resolve(value);
      },
    });
  });
  mgr.finishExternal(job, { exitCode: code, signal: "", timedOut: false, stopped: false, usage: {}, ended: Date.now(), durationMs: 0 });
  return [code, fs.readFileSync(job.stdoutPath, "utf-8")];
}

test("shellQuote leaves safe words untouched and single-quotes everything else", () => {
  expect(shellQuote("abc/def-1.txt")).toBe("abc/def-1.txt");
  expect(shellQuote("a b")).toBe("'a b'");
  expect(shellQuote("it's")).toBe("'it'\"'\"'s'");
  expect(shellQuote("")).toBe("''");
});

test("a shell session reports readiness, runs commands with a done signal and keeps state in the snapshot", async () => {
  const { mgr, pool } = setup("basic");
  const [shell, reason] = await pool.get("main", () => env, "/tmp", 15000);
  expect(reason).toBe("new");
  expect(shell.alive()).toBe(true);
  expect(fs.readFileSync(path.join(shell.stateDir, "shell.pid"), "utf-8")).toBe(String(shell.pid));
  const [code, out] = await runCommand(mgr, shell, "echo hello; kept=1; cd /usr");
  expect(code).toBe(0);
  expect(out).toBe("hello\n");
  const state = fs.readFileSync(path.join(shell.stateDir, "state.sh"), "utf-8");
  expect(state).toContain("kept=");
  expect(state).not.toContain("__danaco_state");
  expect(fs.statSync(path.join(shell.stateDir, "state.sh")).mode & 0o777).toBe(0o600);
  expect(shell.cwd()).toBe("/usr");
  const [, again] = await runCommand(mgr, shell, "echo $kept; pwd");
  expect(again).toBe("1\n/usr\n");
  const [exitCode] = await runCommand(mgr, shell, "exit 7");
  expect(exitCode).toBe(1007);
  expect(shell.alive()).toBe(false);
  const [restored, why] = await pool.get("main", () => env, "/tmp", 15000);
  expect(why).toBe("restored");
  const [, after] = await runCommand(mgr, restored, "echo $kept; pwd");
  expect(after).toBe("1\n/usr\n");
  expect(pool.describe()[0]).toMatchObject({ shell: "main", alive: true, busy: false, cwd: "/usr", job: "" });
  await pool.closeAll();
}, 20000);

test("the done signal finds the callback of a job whose directory contains spaces", async () => {
  const { mgr, pool, root } = setup("with spaces");
  expect(root).toContain(" ");
  const [shell] = await pool.get("main", () => env, "/tmp", 15000);
  const job = mgr.beginExternal("echo spaced", shell.pid, { cwd: "/tmp", env: {} });
  expect(job.directory).toContain(" ");
  await shell.acquire(1000);
  const code = await new Promise<number>((resolve) => {
    shell.run(job, {
      onDone: (value) => {
        shell.release();
        resolve(value);
      },
    });
  });
  expect(code).toBe(0);
  expect(fs.readFileSync(job.stdoutPath, "utf-8")).toBe("spaced\n");
  await pool.closeAll();
}, 20000);

test("acquire serialises calls and throws SessionBusy with the current job id after the timeout", async () => {
  const { mgr, pool } = setup("busy");
  const [shell] = await pool.get("main", () => env, "/tmp", 15000);
  const job = mgr.beginExternal("sleep 2", shell.pid, { cwd: "/tmp", env: {} });
  await shell.acquire(1000);
  let finished = false;
  shell.run(job, { onDone: () => { finished = true; shell.release(); } });
  let error: unknown = null;
  try {
    await shell.acquire(200);
  } catch (failure) {
    error = failure;
  }
  expect(error).toBeInstanceOf(SessionBusy);
  expect((error as Error).message).toBe(job.jobId);
  expect(pool.describe()[0]?.busy).toBe(true);
  expect(pool.describe()[0]?.job).toBe(job.jobId);
  await shell.acquire(5000);
  expect(finished).toBe(true);
  shell.release();
  await pool.reset("main");
  expect(fs.existsSync(path.join(pool.stateDir("main"), "state.sh"))).toBe(false);
  expect(pool.names()).toEqual([]);
}, 20000);

test("the prelude restores the snapshot in a separate process and detach makes the shell exit after the current command", async () => {
  const { mgr, pool } = setup("prelude");
  const [shell] = await pool.get("main", () => env, "/tmp", 15000);
  await runCommand(mgr, shell, "export FROM_SNAPSHOT=yes");
  const prelude = pool.prelude("main");
  expect(prelude).toContain("state.sh");
  const job = mgr.start("echo $FROM_SNAPSHOT", { cwd: "/tmp", env, prelude });
  await mgr.waitDone(job, 10000);
  expect(fs.readFileSync(job.stdoutPath, "utf-8")).toBe("yes\n");
  shell.detach();
  expect(shell.detached).toBe(true);
  const [fresh, reason] = await pool.get("main", () => env, "/tmp", 15000);
  expect(reason).toBe("restored");
  expect(fresh).not.toBe(shell);
  await pool.closeAll();
}, 20000);
