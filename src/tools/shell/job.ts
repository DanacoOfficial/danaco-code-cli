// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Model zadania `job-N`: metadane, wynik, ścieżki plików wyjścia, stan wyprowadzony z plików
// i prefiks ograniczeń zasobów.

import path from "node:path";
import { fileMtime, readJson } from "./files.ts";
import { outputPercent } from "./output.ts";
import { compileProgressRegex } from "./text.ts";

type JobState = "running" | "done" | "failed" | "stopped" | "lost";

const STATE_LABELS: Record<JobState, string> = { running: "RUN", done: "DONE", failed: "FAIL", stopped: "STOP", lost: "FAIL" };

/** Sygnały dopuszczone w `Jobs action=stop` i ich numery. */
const SIGNAL_NAMES: Record<string, number> = { TERM: 15, INT: 2, HUP: 1, KILL: 9 };

/** Tryby powiadomienia o końcu zadania w tle. */
const NOTIFY_MODES = ["none", "exit", "error"] as const;

type NotifyMode = (typeof NOTIFY_MODES)[number];

const PROGRESS_VARIABLE = "DANACO_TOOLS_SHELL_JOB_PROGRESS";

/** Kod wyjścia po przekroczeniu limitu czasu. */
const TIMEOUT_EXIT = 124;

/** Treść `result.json`. */
interface JobResult {
  exitCode: number | null;
  signal: string;
  timedOut: boolean;
  stopped: boolean;
  usage: Record<string, number>;
  ended: number;
  durationMs: number;
  runnerError?: string;
}

interface JobLimits {
  max_mem_mb?: number;
  max_cpu_s?: number;
  nice?: number;
}

/** Metadane zadania zapisywane w `meta.json`. */
interface JobMeta {
  job_id: string;
  session: string;
  command: string;
  cwd: string;
  label: string;
  background: boolean;
  started: number;
  timeout_s: number;
  merge_stderr: boolean;
  limits: JobLimits;
  extra_env: Record<string, string>;
  rerun_of: string;
  runner_pid: number;
  runner_start: string;
  track_cwd: boolean;
  stdin_path: string;
  progress_regex: string;
  notify: string;
  handed_off: boolean;
  internal: boolean;
}

/** Wartości domyślne pól pominiętych w `meta.json`. */
const META_DEFAULTS: JobMeta = {
  job_id: "", session: "", command: "", cwd: "", label: "", background: false, started: 0, timeout_s: 0, merge_stderr: false,
  limits: {}, extra_env: {}, rerun_of: "", runner_pid: 0, runner_start: "", track_cwd: false, stdin_path: "", progress_regex: "",
  notify: "", handed_off: false, internal: false,
};

/** Zadanie `job-N`; stan wynika z plików (brak wyniku: `running` albo `lost`). Czasy w ms od epoki. */
class Job {
  readonly directory: string;
  readonly meta: JobMeta;
  result: JobResult | null = null;
  lost = false;

  constructor(directory: string, meta: Partial<JobMeta>) {
    this.directory = directory;
    this.meta = { ...META_DEFAULTS, ...meta, limits: { ...(meta.limits ?? {}) }, extra_env: { ...(meta.extra_env ?? {}) } };
  }

  get jobId(): string {
    return this.meta.job_id;
  }

  get stdoutPath(): string {
    return path.join(this.directory, "stdout.txt");
  }

  /** Plik stderr zadania; przy `merge_stderr` ten sam co stdout. */
  get stderrPath(): string {
    return this.meta.merge_stderr ? this.stdoutPath : path.join(this.directory, "stderr.txt");
  }

  get progressPath(): string {
    return path.join(this.directory, "progress");
  }

  /** Czy zadanie ma wynik albo zostało uznane za utracone. */
  get finished(): boolean {
    return this.result !== null || this.lost;
  }

  get state(): JobState {
    if (this.result === null) return this.lost ? "lost" : "running";
    if (this.result.stopped) return "stopped";
    return this.result.exitCode === 0 && !this.result.timedOut ? "done" : "failed";
  }

  get exitCode(): number | null {
    return this.result === null ? null : this.result.exitCode;
  }

  get runnerError(): string {
    return this.result?.runnerError ?? "";
  }

  get signalName(): string {
    return this.result?.signal ?? "";
  }

  get timedOut(): boolean {
    return this.result?.timedOut === true;
  }

  get ended(): number | null {
    return this.result === null ? null : this.result.ended;
  }

  get usage(): Record<string, number> {
    return this.result?.usage ?? {};
  }

  /** Czas trwania w ms: z wyniku, a dla trwającego zadania od startu do `now`. */
  durationMs(now: number): number {
    if (this.result !== null) return Math.floor(this.result.durationMs);
    return Math.max(0, Math.floor(now - this.meta.started));
  }

  /** Sekundy od ostatniego zapisu do plików wyjścia albo postępu. */
  idleSeconds(now: number): number {
    const last = Math.max(this.meta.started, fileMtime(this.stdoutPath), fileMtime(this.stderrPath), fileMtime(this.progressPath));
    return Math.max(0, Math.floor((now - last) / 1000));
  }

  /** Wiek w sekundach: do końca zadania zakończonego, do `now` trwającego. */
  ageSeconds(now: number): number {
    const end = this.finished && this.ended !== null ? this.ended : now;
    return Math.max(0, Math.floor((end - this.meta.started) / 1000));
  }

  /** Procent z ostatniego trafienia `progress_regex` w końcu plików wyjścia albo `null`. */
  progressPercent(maxChars: number, window: number): number | null {
    const pattern = compileProgressRegex(this.meta.progress_regex, maxChars);
    return pattern === null ? null : outputPercent(this.stdoutPath, this.stderrPath, pattern, window);
  }

  toMeta(): Record<string, unknown> {
    return { ...this.meta };
  }
}

function jobFromDirectory(directory: string): Job | null {
  const meta = readJson(path.join(directory, "meta.json"));
  if (meta === null) return null;
  return new Job(directory, meta as Partial<JobMeta>);
}

function isJobId(value: string): boolean {
  return /^job-\d+$/.test(value);
}

/** Ograniczenia w podpowłoce (pamięć wirtualna w MB, czas CPU w s, `nice`), aby stan sesji się nie zmieniał. */
function limitPrefix(limits: JobLimits): string {
  const parts: string[] = [];
  if ((limits.max_mem_mb ?? 0) > 0) parts.push("ulimit -S -v " + Math.floor(limits.max_mem_mb ?? 0) * 1024 + " || exit 125; ");
  if ((limits.max_cpu_s ?? 0) > 0) parts.push("ulimit -S -t " + Math.floor(limits.max_cpu_s ?? 0) + " || exit 125; ");
  if ((limits.nice ?? 0) > 0) parts.push("renice -n " + Math.floor(limits.nice ?? 0) + " -p $BASHPID >/dev/null 2>&1; ");
  return parts.join("");
}

function hasLimits(limits: JobLimits): boolean {
  return (limits.max_mem_mb ?? 0) > 0 || (limits.max_cpu_s ?? 0) > 0 || (limits.nice ?? 0) > 0;
}

export { Job, STATE_LABELS, SIGNAL_NAMES, NOTIFY_MODES, PROGRESS_VARIABLE, TIMEOUT_EXIT, jobFromDirectory, isJobId, limitPrefix, hasLimits };
export type { JobState, JobResult, JobLimits, JobMeta, NotifyMode };
