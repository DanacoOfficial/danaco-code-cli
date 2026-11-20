// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Akcje zadań cyklicznych: polecenie bash w odłączonej grupie procesów (wyjście do pliku, limit
// czasu, blokada nakładania) oraz komunikat do skrzynki sesji `inbox.jsonl`; bez agentów AI.

import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, unlinkSync, writeSync } from "node:fs";
import { constants as osConstants } from "node:os";
import { dirname, join } from "node:path";
import { redactSecrets } from "../../auth/index.ts";
import type { EnvSource } from "../../config/index.ts";
import type { Clock } from "../../shared/index.ts";
import { commandEnvironment } from "./environment.ts";
import type { PathGuard } from "./guard.ts";
import { tryLock } from "./locks.ts";
import type { FileLock } from "./locks.ts";
import type { CronSettings } from "./settings.ts";
import { safeAudit, safeEvent } from "./sink.ts";
import type { CronSink } from "./sink.ts";
import { DIRECTORY_MODE, FILE_MODE } from "./store.ts";
import type { CronJob, CronStore } from "./store.ts";
import { MS_PER_SECOND, formatFileStamp, formatTime } from "./time.ts";

/** Nazwa pomocnicza, pod którą uruchomienia trafiają do podglądu; nie jest narzędziem. */
const RUN_TOOL = "CronRun";
/** Wrapper bash: wykonuje polecenie, dopisuje kod wyjścia do logu i zwraca go dalej. */
const WRAPPER = 'bash -c "$1"; code=$?; printf "\\n[end: code %s]\\n" "$code"; exit "$code"';
/** Prawa pliku skrzynki sesji: konto i grupa sesji. */
const INBOX_MODE = 0o660;

/** Wynik startu polecenia: PID, plik wyjścia i obietnica zakończenia (po zapisie `last_exit`). */
interface RunHandle {
  pid: number;
  log: string;
  done: Promise<void>;
}

interface MessageHandle {
  inbox: string;
}

/** Zadanie przejęte do uruchomienia; dla bash niesie zdobytą blokadę nakładania. */
interface ClaimedJob {
  job: CronJob;
  lock: FileLock | null;
}

/** Wykonawca akcji sesji; śledzi procesy, aby kończyć całe grupy (SIGTERM, po zwłoce SIGKILL). */
class CronActions {
  readonly #store: CronStore;
  readonly #settings: CronSettings;
  readonly #clock: Clock;
  readonly #sink: CronSink;
  readonly #guard: PathGuard;
  readonly #env: EnvSource;
  readonly #running = new Map<number, { jobId: string; child: ChildProcess }>();
  readonly #pending = new Set<Promise<void>>();

  constructor(store: CronStore, settings: CronSettings, clock: Clock, sink: CronSink, guard: PathGuard, env: EnvSource) {
    this.#store = store;
    this.#settings = settings;
    this.#clock = clock;
    this.#sink = sink;
    this.#guard = guard;
    this.#env = env;
  }

  /** Liczba procesów poleceń, które jeszcze działają. */
  get runningCount(): number {
    return this.#running.size;
  }

  /** Czeka na zakończenie wszystkich uruchomionych poleceń (zapis `last_exit` i zdarzenia). */
  async drain(): Promise<void> {
    while (this.#pending.size > 0) await Promise.allSettled([...this.#pending]);
  }

  /** Katalog plików wyjścia `<sesja>/cron/output`, tworzony z prawami 0770. */
  outputDirectory(): string {
    const path = join(this.#store.directory(true), "output");
    mkdirSync(path, { recursive: true, mode: DIRECTORY_MODE });
    return path;
  }

  pruneLogs(directory: string, jobId: string): void {
    const prefix = jobId + "-";
    const logs = readdirSync(directory).filter((name) => name.startsWith(prefix) && name.endsWith(".log")).sort();
    const excess = Math.max(0, logs.length - this.#settings.keepLogsPerJob);
    for (const name of logs.slice(0, excess)) {
      try {
        unlinkSync(join(directory, name));
      } catch {
        continue;
      }
    }
  }

  /** Ostatnie niepuste wiersze logu, zamaskowane i ucięte; brak pliku daje pustą listę. */
  tail(path: string): string[] {
    let content: string;
    try {
      content = readFileSync(path, "utf8");
    } catch {
      return [];
    }
    const lines = content.split(/\r?\n/).filter((line) => line.trim() !== "").map((line) => redactSecrets(line).slice(0, this.#settings.tailLineChars));
    return this.#settings.tailLines === 0 ? [] : lines.slice(-this.#settings.tailLines);
  }

  /**
   * Blokada nakładania zadania (plik `<id>.run.lock` w katalogu zadań, bez czekania). Zwraca
   * uchwyt albo `null`, gdy poprzednie uruchomienie — także z innego procesu sesji — jeszcze trwa.
   */
  acquireRunLock(jobId: string): FileLock | null {
    return tryLock(join(this.#store.directory(true), jobId + ".run.lock"));
  }

  /** Posyła sygnał całej grupie procesów polecenia; brak procesu jest pomijany. */
  #killGroup(child: ChildProcess, signal: NodeJS.Signals): void {
    if (child.pid === undefined) return;
    try {
      process.kill(-child.pid, signal);
    } catch {
      return;
    }
  }

  /** Kończy grupę procesów: SIGTERM, a po `killGraceS` SIGKILL (o ile proces jeszcze działa). */
  #stopProcess(child: ChildProcess): void {
    this.#killGroup(child, "SIGTERM");
    this.#clock.setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) this.#killGroup(child, "SIGKILL");
    }, this.#settings.killGraceS * MS_PER_SECOND, { unref: true });
  }

  /** Kod wyjścia procesu albo ujemny numer sygnału, gdy proces został zabity. */
  #exitCode(code: number | null, signal: NodeJS.Signals | null): number {
    if (code !== null) return code;
    const number = signal === null ? 0 : osConstants.signals[signal];
    return number === undefined ? -1 : -number;
  }

  #recordExit(jobId: string, code: number): void {
    try {
      this.#store.transaction((document) => {
        const record = document.find(jobId);
        if (record !== undefined) record.last_exit = code;
      });
    } catch {
      return;
    }
  }

  /** Dopisuje notatkę do pliku wyjścia; błąd zapisu jest pomijany. */
  #appendNote(log: string, note: string): void {
    try {
      const descriptor = openSync(log, "a", FILE_MODE);
      try {
        writeSync(descriptor, note);
      } finally {
        closeSync(descriptor);
      }
    } catch {
      return;
    }
  }

  /** Czeka na koniec procesu z limitem czasu; po limicie kończy grupę. Brak startu (`error` bez PID) kończy przebieg kodem -1. */
  #finish(child: ChildProcess, job: CronJob, log: string, startedMs: number, lock: FileLock | null): Promise<void> {
    const limit = job.action.type === "bash" && job.action.timeout_s > 0 ? job.action.timeout_s : this.#settings.timeoutS;
    return new Promise<void>((resolveDone) => {
      let timedOut = false;
      let settled = false;
      const cancelTimeout = this.#clock.setTimeout(() => {
        timedOut = true;
        this.#stopProcess(child);
        this.#appendNote(log, "\n[interrupted: time limit of " + limit + " s exceeded]\n");
      }, limit * MS_PER_SECOND, { unref: true });
      const settle = (exitCode: number): void => {
        if (settled) return;
        settled = true;
        cancelTimeout();
        this.#running.delete(child.pid ?? 0);
        lock?.release();
        const elapsed = Math.round(((this.#clock.now() - startedMs) / MS_PER_SECOND) * 10) / 10;
        this.#recordExit(job.id, exitCode);
        safeEvent(this.#sink, {
          kind: "process", tool: RUN_TOOL, state: exitCode === 0 ? "ok" : "error", target: job.id,
          message: "Cron " + job.id + ": " + (timedOut ? "interrupted after " + limit + " s" : "finished, code " + exitCode),
          fields: { job: job.id, exit_code: exitCode, tail: this.tail(log), elapsed_s: elapsed, timed_out: timedOut },
        });
        resolveDone();
      };
      child.once("exit", (code, signal) => settle(this.#exitCode(code, signal)));
      child.on("error", (failure: NodeJS.ErrnoException) => {
        if (child.pid !== undefined) return;
        this.#appendNote(log, "\n[start failed: " + (failure.code ?? failure.message) + "]\n");
        settle(-1);
      });
    });
  }

  /**
   * Uruchamia polecenie zadania w odłączonej grupie procesów; wyjście trafia do pliku 0600 w
   * katalogu `output`. Przed startem sprawdza ponownie `cwd`; każdy błąd startu zwalnia blokadę.
   */
  runBash(job: CronJob, nowMs: number, lock: FileLock | null): RunHandle {
    if (job.action.type !== "bash") throw new Error("Unknown action kind: " + job.action.type + ".");
    const action = job.action;
    const directory = this.outputDirectory();
    this.pruneLogs(directory, job.id);
    const log = join(directory, job.id + "-" + formatFileStamp(nowMs) + ".log");
    let child: ChildProcess;
    try {
      const cwd = action.cwd ? this.#guard("read", action.cwd, RUN_TOOL) : undefined;
      const descriptor = openSync(log, "a", FILE_MODE);
      try {
        child = spawn("bash", ["-c", WRAPPER, "cron", action.command], {
          ...(cwd !== undefined ? { cwd } : {}), detached: true, stdio: ["ignore", descriptor, descriptor], env: commandEnvironment(this.#env),
        });
      } finally {
        closeSync(descriptor);
      }
    } catch (failure) {
      lock?.release();
      throw failure;
    }
    const pid = child.pid ?? 0;
    child.unref();
    this.#running.set(pid, { jobId: job.id, child });
    const digest = createHash("sha256").update(action.command, "utf8").digest("hex").slice(0, this.#settings.commandShaChars);
    safeAudit(this.#sink, { event: "cron_run", tool: RUN_TOOL, job: job.id, pid, command_sha: digest });
    safeEvent(this.#sink, {
      kind: "process", tool: RUN_TOOL, state: "running", target: job.id,
      message: "Cron " + job.id + ": " + redactSecrets(action.command).slice(0, this.#settings.previewCommandChars),
      fields: { job: job.id, pid, log },
    });
    const done = this.#finish(child, job, log, nowMs, lock);
    this.#pending.add(done);
    void done.finally(() => this.#pending.delete(done));
    return { pid, log, done };
  }

  /** Kończy procesy jednego zadania (grupy procesów); zwraca liczbę zatrzymywanych procesów. */
  terminateJob(jobId: string): number {
    const targets = [...this.#running.values()].filter((entry) => entry.jobId === jobId);
    for (const entry of targets) this.#stopProcess(entry.child);
    return targets.length;
  }

  /**
   * Kończy wszystkie procesy zadań (koniec procesu Danaco Code): SIGTERM, czekanie do
   * `exitGraceS` w trybie synchronicznym, potem SIGKILL. Zwraca liczbę zatrzymywanych procesów.
   */
  terminateAll(): number {
    const targets = [...this.#running.values()];
    for (const entry of targets) this.#killGroup(entry.child, "SIGTERM");
    const deadline = this.#clock.monotonicNow() + this.#settings.exitGraceS * MS_PER_SECOND;
    while (this.#clock.monotonicNow() < deadline && targets.some((entry) => entry.child.exitCode === null && entry.child.signalCode === null))
      Bun.sleepSync(this.#settings.lockRetryMs);
    for (const entry of targets) this.#killGroup(entry.child, "SIGKILL");
    return targets.length;
  }

  /** Dopisuje komunikat zadania do skrzynki sesji `inbox.jsonl` (jeden wiersz JSON, 0660). */
  postMessage(job: CronJob, nowMs: number): MessageHandle {
    if (job.action.type !== "message") throw new Error("Unknown action kind: " + job.action.type + ".");
    const path = this.#store.inboxPath();
    mkdirSync(dirname(path), { recursive: true, mode: DIRECTORY_MODE });
    const entry = { ts: formatTime(nowMs), source: "cron", job: job.id, text: job.action.text };
    const descriptor = openSync(path, "a", INBOX_MODE);
    try {
      writeSync(descriptor, JSON.stringify(entry) + "\n");
    } finally {
      closeSync(descriptor);
    }
    safeEvent(this.#sink, { kind: "process", tool: RUN_TOOL, state: "ok", target: job.id, message: "Cron " + job.id + ": message to the session inbox", fields: { job: job.id, inbox: path } });
    return { inbox: path };
  }

  /** Wykonuje akcję zadania według rodzaju; nieznany rodzaj jest błędem. */
  execute(claimed: ClaimedJob, nowMs: number): RunHandle | MessageHandle {
    const kind = (claimed.job.action as { type: string }).type;
    if (kind === "bash") return this.runBash(claimed.job, nowMs, claimed.lock);
    if (kind === "message") return this.postMessage(claimed.job, nowMs);
    throw new Error("Unknown action kind: " + kind + ".");
  }
}

export { CronActions, RUN_TOOL, WRAPPER };
export type { ClaimedJob, MessageHandle, RunHandle };
