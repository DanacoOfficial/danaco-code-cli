// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł menedżera zadań. Odpowiada za zadania jednej sesji w jej podkatalogu katalogu zadań:
// przydział identyfikatorów, start runnera, rejestrację poleceń trwałej powłoki jako zadań,
// odczyt stanu z plików, oczekiwanie na zdarzenia i zatrzymanie grupy procesów.

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { sleep } from "../../shared/index.ts";
import type { Clock } from "../../shared/index.ts";
import { atomicWrite, jobFile, processAlive, processStart, readJson, safeName, writeJson } from "./files.ts";
import { Job, PROGRESS_VARIABLE, SIGNAL_NAMES, STATE_LABELS, isJobId, jobFromDirectory } from "./job.ts";
import type { JobLimits, JobResult } from "./job.ts";
import { JobLimit, JobNotFound, Notifier, killGroup, swallow } from "./notifier.ts";
import { pruneOld, purgeJobs } from "./prune.ts";
import type { PruneHost } from "./prune.ts";
import { RUNNER_PATH } from "./runner.ts";
import { waitAny, waitDone, waitEvent } from "./waiting.ts";
import type { WaitHost } from "./waiting.ts";
import type { ShellSettings } from "./settings.ts";

// --- Opcje startu zadania ---
/** Argumenty `start` i `beginExternal`; `cwd` i `env` są wymagane. */
interface StartOptions {
  cwd: string;
  env: Record<string, string>;
  timeout_s?: number;
  stdin_text?: string | null;
  stdin_file?: string | null;
  merge_stderr?: boolean;
  label?: string;
  limits?: JobLimits | null;
  background?: boolean;
  extra_env?: Record<string, string> | null;
  rerun_of?: string;
  progress_regex?: string;
  notify?: string;
  prelude?: string;
  argv?: string[] | null;
}

/** Wywołania zwrotne menedżera: koniec zadania i zmiana stanu. */
interface ManagerHooks {
  onFinish?: (job: Job) => void;
  onState?: (job: Job, reason: string) => void;
}

// --- Menedżer zadań sesji ---
/**
 * Zadania jednej sesji w `jobsDir/<sesja>`; identyfikatory przydziela atomowy `mkdir`. Limity
 * (`JOBS_MAX`, `JOBS_KEEP_DAYS`, `JOBS_STALL_S`) pochodzą z ustawień, czas z zegara.
 */
class JobManager {
  readonly jobsDir: string;
  readonly session: string;
  readonly sessionDir: string;
  readonly clock: Clock;
  settings: ShellSettings;
  readonly #events = new Map<string, Notifier>();
  readonly #cancels = new Map<string, () => void>();
  readonly #hooks: ManagerHooks;

  constructor(jobsDir: string, session: string, settings: ShellSettings, clock: Clock, hooks: ManagerHooks = {}) {
    this.jobsDir = jobsDir;
    this.session = session;
    this.settings = settings;
    this.clock = clock;
    this.#hooks = hooks;
    this.sessionDir = path.join(jobsDir, safeName(session));
  }

  /** Najwyższa liczba działających zadań w tle (co najmniej 1). */
  get jobsMax(): number {
    return Math.max(1, Math.floor(this.settings.JOBS_MAX));
  }

  /** Próg bezczynności stanu STALL w sekundach (0 wyłącza). */
  get stallSeconds(): number {
    return Math.max(0, Math.floor(this.settings.JOBS_STALL_S));
  }

  /** Zgłasza zmianę stanu zadania; błąd wywołania zwrotnego jest pomijany. */
  #stateChanged(job: Job, reason: string): void {
    try {
      this.#hooks.onState?.(job, reason);
    } catch {
      return;
    }
  }

  /** Zgłasza koniec zadania; błąd wywołania zwrotnego jest pomijany. */
  #finished(job: Job): void {
    try {
      this.#hooks.onFinish?.(job);
    } catch {
      return;
    }
  }

  /** Tworzy katalog zadań i katalog sesji z prawami 0700. */
  ensureDirs(): void {
    fs.mkdirSync(this.jobsDir, { recursive: true, mode: 0o700 });
    fs.mkdirSync(this.sessionDir, { recursive: true, mode: 0o700 });
  }

  /** Plik z zapamiętanym katalogiem roboczym sesji. */
  get cwdStatePath(): string {
    return path.join(this.sessionDir, "cwd");
  }

  /** Katalog zapamiętany z poprzedniego wywołania (istniejący), inaczej `fallback`. */
  getCwd(fallback: string): string {
    let value = "";
    try {
      value = fs.readFileSync(this.cwdStatePath, "utf-8").trim();
    } catch {
      value = "";
    }
    return value !== "" && fs.existsSync(value) && fs.statSync(value).isDirectory() ? value : fallback;
  }

  /** Zapamiętuje katalog roboczy sesji. */
  setCwd(target: string): void {
    this.ensureDirs();
    atomicWrite(this.cwdStatePath, target);
  }

  /** Przydziela kolejny identyfikator i katalog atomowym `mkdir`; kolizja daje następny numer. */
  #allocate(): [string, string] {
    this.ensureDirs();
    const numbers = fs.readdirSync(this.sessionDir).filter(isJobId).map((name) => Number(name.slice(4)));
    let number = 1 + Math.max(0, ...numbers);
    for (;;) {
      const directory = path.join(this.sessionDir, "job-" + number);
      try {
        fs.mkdirSync(directory, { mode: 0o700 });
        return ["job-" + number, directory];
      } catch (failure) {
        const code = (failure as NodeJS.ErrnoException).code;
        if (code === "EEXIST") number++;
        else if (code === "ENOENT") this.ensureDirs();
        else throw failure;
      }
    }
  }

  /** Działające zadania w tle. */
  runningBackground(): Job[] {
    return this.listJobs(true).filter((job) => !job.finished);
  }

  /** Rezerwuje zadanie (katalog, `meta.json` bez PID); limit zadań w tle daje `JobLimit`. */
  #reserve(command: string, options: StartOptions): Job {
    const background = options.background === true;
    if (background && this.runningBackground().length >= this.jobsMax) throw new JobLimit(this.jobsMax);
    const [jobId, directory] = this.#allocate();
    const stdinPath = options.stdin_text !== undefined && options.stdin_text !== null ? path.join(directory, "stdin.txt") : (options.stdin_file ?? "");
    const job = new Job(directory, {
      job_id: jobId, session: this.session, command, cwd: options.cwd, label: options.label ?? "", background, started: this.clock.now(),
      timeout_s: options.timeout_s ?? 0, merge_stderr: options.merge_stderr === true, limits: { ...(options.limits ?? {}) },
      extra_env: { ...(options.extra_env ?? {}) }, rerun_of: options.rerun_of ?? "", stdin_path: stdinPath,
      progress_regex: options.progress_regex ?? "", notify: options.notify ?? "",
    });
    writeJson(jobFile(directory, "meta.json"), job.toMeta());
    return job;
  }

  /** Tworzy puste pliki wyjścia i postępu oraz zapisuje wejście z `stdin_text`. */
  #touchOutputs(job: Job, stdinText: string | null | undefined): void {
    for (const name of ["stdout.txt", "stderr.txt", "progress"]) fs.closeSync(fs.openSync(jobFile(job.directory, name), "a", 0o600));
    if (stdinText !== undefined && stdinText !== null) atomicWrite(job.meta.stdin_path, stdinText);
  }

  /**
   * Uruchamia zadanie (runner w tle) i zwraca je bez czekania; `JobLimit` przy przekroczeniu
   * liczby zadań w tle. Błąd startu runnera trafia do `result.json` jako `runnerError` (kod 127).
   */
  start(command: string, options: StartOptions): Job {
    const job = this.#reserve(command, options);
    this.#touchOutputs(job, options.stdin_text);
    const script = (options.prelude !== undefined && options.prelude !== "" ? options.prelude + "\n" : "") + command;
    writeJson(jobFile(job.directory, "spec.json"), {
      argv: options.argv ?? [], script, cwd: job.meta.cwd, timeout_s: job.meta.timeout_s, stdout: job.stdoutPath,
      stderr: jobFile(job.directory, "stderr.txt"), merge: job.meta.merge_stderr, stdin: job.meta.stdin_path, limits: job.meta.limits,
      term_grace_s: this.settings.TERM_GRACE_S,
    });
    const env = { ...options.env, [PROGRESS_VARIABLE]: job.progressPath };
    const event = new Notifier();
    this.#events.set(job.jobId, event);
    const logFd = fs.openSync(jobFile(job.directory, "runner.log"), "a", 0o600);
    const child = spawn(process.execPath, [RUNNER_PATH, "run", job.directory], { env, stdio: ["ignore", logFd, logFd], detached: true });
    fs.closeSync(logFd);
    child.unref();
    const settle = (): void => {
      job.result = null;
      this.refresh(job);
      event.set();
      this.#stateChanged(job, "job-exit");
      this.#finished(job);
    };
    child.once("error", (error: Error) => {
      this.#writeFallback(job, { exitCode: 127, signal: "", timedOut: false, stopped: false, usage: {}, ended: this.clock.now(), durationMs: 0, runnerError: error.name + ": " + error.message });
      settle();
    });
    if (child.pid !== undefined) {
      job.meta.runner_pid = child.pid;
      job.meta.runner_start = processStart(child.pid);
      writeJson(jobFile(job.directory, "meta.json"), job.toMeta());
      this.#stateChanged(job, "job-start");
    }
    child.once("exit", settle);
    return job;
  }

  /**
   * Rejestruje polecenie wykonywane przez proces zewnętrzny (`pid`, własna grupa procesów) jako
   * zadanie: katalog, meta.json, pliki wyjścia i `pgid`; wynik zapisuje proces zewnętrzny albo
   * `finishExternal`.
   */
  beginExternal(command: string, pid: number, options: StartOptions): Job {
    const job = this.#reserve(command, options);
    this.#touchOutputs(job, options.stdin_text);
    job.meta.runner_pid = pid;
    job.meta.runner_start = processStart(pid);
    writeJson(jobFile(job.directory, "meta.json"), job.toMeta());
    writeJson(jobFile(job.directory, "pgid"), { pgid: pid });
    this.#events.set(job.jobId, new Notifier());
    this.#stateChanged(job, "job-start");
    return job;
  }

  /** Polecenie zewnętrzne przekracza czas pierwszego planu: zadanie staje się zadaniem w tle. */
  detachExternal(job: Job): void {
    job.meta.background = true;
    job.meta.handed_off = true;
    writeJson(jobFile(job.directory, "meta.json"), job.toMeta());
    this.#stateChanged(job, "job-background");
  }

  /**
   * Zakłada zadanie w tle dla trwającego wywołania narzędzia `tool`; limit zadań go nie dotyczy.
   */
  beginInternal(tool: string, cancel?: () => void): Job {
    const job = this.#reserve(tool + " (tool call)", { cwd: process.cwd(), env: {}, label: tool });
    this.#touchOutputs(job, null);
    job.meta.background = true;
    job.meta.handed_off = true;
    job.meta.internal = true;
    job.meta.runner_pid = process.pid;
    job.meta.runner_start = processStart(process.pid);
    writeJson(jobFile(job.directory, "meta.json"), job.toMeta());
    this.#events.set(job.jobId, new Notifier());
    if (cancel !== undefined) this.#cancels.set(job.jobId, cancel);
    this.#stateChanged(job, "job-background");
    return job;
  }

  /** Wynik wywołania przeniesionego w tło: treść do stdout.txt i `result.json`. */
  finishInternal(job: Job, text: string, failed: boolean): void {
    this.#cancels.delete(job.jobId);
    if (readJson(jobFile(job.directory, "result.json")) === null) {
      fs.appendFileSync(job.stdoutPath, text === "" || text.endsWith("\n") ? text : text + "\n");
      const ended = this.clock.now();
      this.#writeFallback(job, { exitCode: failed ? 1 : 0, signal: "", timedOut: false, stopped: false, usage: {}, ended, durationMs: Math.floor(ended - job.meta.started) });
    }
    this.finishExternal(job);
  }

  /** Zapisuje rezerwowy `result.json`. */
  #writeFallback(job: Job, result: JobResult): void {
    writeJson(jobFile(job.directory, "result.json"), { ...result });
  }

  /**
   * Koniec polecenia zewnętrznego: brakujący `result.json` uzupełnia `fallback`; zdarzenia jak przy
   * runnerze.
   */
  finishExternal(job: Job, fallback?: JobResult): void {
    if (fallback !== undefined && readJson(jobFile(job.directory, "result.json")) === null) this.#writeFallback(job, fallback);
    job.result = null;
    this.refresh(job);
    let event = this.#events.get(job.jobId);
    if (event === undefined) this.#events.set(job.jobId, (event = new Notifier()));
    event.set();
    this.#stateChanged(job, "job-exit");
    this.#finished(job);
  }

  /** Odczyt stanu z plików: wynik runnera albo wykrycie zaginionego runnera. */
  refresh(job: Job): Job {
    if (job.result !== null) return job;
    job.result = readJson(jobFile(job.directory, "result.json")) as JobResult | null;
    const starting = job.meta.runner_pid === 0 && this.clock.now() - job.meta.started < this.settings.STARTUP_GRACE_S * 1000;
    if (job.result === null && !starting && !processAlive(job.meta.runner_pid, job.meta.runner_start)) {
      job.result = readJson(jobFile(job.directory, "result.json")) as JobResult | null;
      job.lost = job.result === null;
    }
    return job;
  }

  /** Zadanie o identyfikatorze `job-N`; inny format albo brak katalogu daje `JobNotFound`. */
  get(jobId: string): Job {
    if (!isJobId(jobId)) throw new JobNotFound(jobId);
    const job = jobFromDirectory(path.join(this.sessionDir, jobId));
    if (job === null) throw new JobNotFound(jobId);
    return this.refresh(job);
  }

  /** Zadania sesji w kolejności numerów; opcjonalnie tylko zadania w tle. */
  listJobs(backgroundOnly = false): Job[] {
    let names: string[];
    try {
      names = fs.readdirSync(this.sessionDir).filter(isJobId).sort((a, b) => Number(a.slice(4)) - Number(b.slice(4)));
    } catch {
      return [];
    }
    const jobs: Job[] = [];
    for (const name of names) {
      const job = jobFromDirectory(path.join(this.sessionDir, name));
      if (job !== null && (job.meta.background || !backgroundOnly)) jobs.push(this.refresh(job));
    }
    return jobs;
  }

  /** Etykieta stanu: RUN, STALL (brak wyjścia dłużej niż `JOBS_STALL_S`), DONE, FAIL, STOP. */
  displayState(job: Job): string {
    if (job.state === "running" && this.stallSeconds > 0 && job.idleSeconds(this.clock.now()) >= this.stallSeconds) return "STALL";
    return STATE_LABELS[job.state];
  }

  /** Sygnał zakończenia zadania (jeśli zadanie jest śledzone w tym procesie). */
  event(job: Job): Notifier | undefined {
    return this.#events.get(job.jobId);
  }

  /** Widok menedżera dla modułu oczekiwania. */
  #waitHost(): WaitHost {
    return { clock: this.clock, readCap: this.settings.READ_CAP, refresh: (job) => this.refresh(job), event: (job) => this.event(job) };
  }

  /** Czeka do zakończenia zadania albo upływu `timeoutMs` (albo anulowania przez `signal`). */
  waitDone(job: Job, timeoutMs: number, signal?: AbortSignal): Promise<Job> {
    return waitDone(this.#waitHost(), job, timeoutMs, signal);
  }

  /**
   * Czeka do `timeoutMs` na zakończenie któregokolwiek z `jobs`; najwcześniej zakończone albo
   * `null`.
   */
  waitAny(jobs: Job[], timeoutMs: number, signal?: AbortSignal): Promise<Job | null> {
    return waitAny(this.#waitHost(), jobs, timeoutMs, signal);
  }

  /**
   * Czeka na koniec zadania, nowe wyjście albo wiersz pasujący do wzorca; zwraca przesunięcia
   * odczytu.
   */
  waitEvent(job: Job, offsets: [number, number], timeoutMs: number, until: string, pattern: RegExp | null, signal?: AbortSignal): Promise<[number, number]> {
    return waitEvent(this.#waitHost(), job, offsets, timeoutMs, until, pattern, signal);
  }

  /** Zatrzymanie zadania wewnętrznego: anulowanie wywołania, bez sygnałów do procesu. */
  #stopInternal(job: Job, signalName: string): Job {
    const cancel = this.#cancels.get(job.jobId);
    this.#cancels.delete(job.jobId);
    swallow(() => cancel?.());
    if (readJson(jobFile(job.directory, "result.json")) === null) {
      const ended = this.clock.now();
      this.#writeFallback(job, { exitCode: null, signal: signalName, timedOut: false, stopped: true, usage: {}, ended, durationMs: Math.floor(ended - job.meta.started) });
    }
    job.result = null;
    this.refresh(job);
    this.#events.get(job.jobId)?.set();
    this.#stateChanged(job, "job-stop");
    return job;
  }

  /**
   * Zatrzymuje całą grupę procesów polecenia; po `graceSeconds` bez zakończenia KILL, potem KILL
   * runnera.
   */
  async stop(job: Job, signalName = "TERM", graceSeconds = this.settings.TERM_GRACE_S): Promise<Job> {
    this.refresh(job);
    if (job.finished) return job;
    if (job.meta.internal) return this.#stopInternal(job, signalName);
    const number = SIGNAL_NAMES[signalName] ?? SIGNAL_NAMES["TERM"] ?? 15;
    fs.writeFileSync(jobFile(job.directory, "stop"), signalName, { encoding: "utf-8" });
    let info: Record<string, unknown> | null = null;
    for (let attempt = 0; attempt < this.settings.STOP_PGID_RETRIES; attempt++) {
      info = readJson(jobFile(job.directory, "pgid"));
      if (info !== null || job.finished) break;
      await sleep(this.settings.STOP_PGID_POLL_MS, this.clock);
      this.refresh(job);
    }
    const pgid = Number(info?.["pgid"] ?? 0);
    if (pgid > 0) killGroup(pgid, number);
    await this.waitDone(job, graceSeconds * 1000);
    if (!job.finished && pgid > 0) {
      killGroup(pgid, 9);
      await this.waitDone(job, 3000);
    }
    if (!job.finished && processAlive(job.meta.runner_pid, job.meta.runner_start)) {
      swallow(() => process.kill(job.meta.runner_pid, "SIGKILL"));
      await this.waitDone(job, 2000);
    }
    this.#stateChanged(job, "job-stop");
    return job;
  }

  /**
   * Usuwa zakończone zadania sesji starsze niż `olderThanSeconds` (liczone od końca); zwraca
   * liczbę.
   */
  purge(olderThanSeconds = 0): number {
    return purgeJobs(this.#pruneHost(), olderThanSeconds);
  }

  /**
   * Sprzątanie po `JOBS_KEEP_DAYS`: zakończone zadania wszystkich sesji z tego katalogu (własne
   * konto).
   */
  pruneOld(): number {
    return pruneOld(this.#pruneHost());
  }

  /** Widok menedżera dla modułu sprzątania. */
  #pruneHost(): PruneHost {
    return {
      jobsDir: this.jobsDir,
      session: this.session,
      keepDays: this.settings.JOBS_KEEP_DAYS,
      now: () => this.clock.now(),
      listJobs: () => this.listJobs(),
      refresh: (job) => this.refresh(job),
      forget: (jobId) => {
        this.#events.delete(jobId);
      },
    };
  }
}

export { JobManager, JobNotFound, JobLimit, Notifier, killGroup };
export type { StartOptions, ManagerHooks };
