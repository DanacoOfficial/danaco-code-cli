// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł operacji na zadaniach cyklicznych. Odpowiada za tworzenie z walidacją i limitami
// (zgoda na polecenie, długości, liczby, polityka ścieżek, limit aktywnych), wykaz i usuwanie.

import type { Clock } from "../../shared/index.ts";
import { ToolError } from "../tool.ts";
import type { CronActions } from "./actions.ts";
import type { PathGuard } from "./guard.ts";
import { ScheduleError, nextAfter, parseExpiry, parseSchedule } from "./schedule.ts";
import type { CronSettings } from "./settings.ts";
import { safeAudit } from "./sink.ts";
import type { CronSink } from "./sink.ts";
import type { CronAction, CronJob, CronStore, JobState } from "./store.ts";
import { floorToSecond, formatTime } from "./time.ts";

// --- Specyfikacja zadania ---
/** Pola wejścia `CronCreate`; wartości są jeszcze niesprawdzone. */
interface CreateSpec {
  schedule?: unknown;
  command?: unknown;
  message?: unknown;
  confirm_command?: unknown;
  timeout_s?: unknown;
  cwd?: unknown;
  max_runs?: unknown;
  expires?: unknown;
  name?: unknown;
}

/** Filtr wykazu: wszystkie zadania albo jeden stan. */
type ListFilter = "all" | JobState;

/** Zamienia wartość na liczbę całkowitą (liczba albo napis z liczbą); inna wartość daje `null`. */
function integerValue(value: unknown): number | null {
  const number = typeof value === "string" ? Number(value.trim() === "" ? Number.NaN : value.trim()) : value;
  return typeof number === "number" && Number.isInteger(number) ? number : null;
}

/** Przycięty napis z pola albo pusty napis dla braku wartości. */
function textValue(value: unknown): string {
  return value === undefined || value === null ? "" : String(value).trim();
}

/** Opis akcji w tekście wyniku: `bash: <polecenie>` albo `message: <tekst>`. */
function actionText(job: CronJob): string {
  return job.action.type === "bash" ? "bash: " + job.action.command : "message: " + job.action.text;
}

// --- Operacje ---
/** Operacje na zadaniach jednej sesji; błędy zgłasza jako `ToolError` z kodami pierwowzoru. */
class CronJobs {
  readonly #store: CronStore;
  readonly #actions: CronActions;
  readonly #settings: CronSettings;
  readonly #clock: Clock;
  readonly #sink: CronSink;
  readonly #guard: PathGuard;

  /** Wiąże operacje z magazynem, akcjami, ustawieniami, zegarem, ujściem i polityką ścieżek. */
  constructor(store: CronStore, actions: CronActions, settings: CronSettings, clock: Clock, sink: CronSink, guard: PathGuard) {
    this.#store = store;
    this.#actions = actions;
    this.#settings = settings;
    this.#clock = clock;
    this.#sink = sink;
    this.#guard = guard;
  }

  /**
   * Tworzy zadanie: dokładnie jedno z `command`/`message`, długości, harmonogram, wygaśnięcie,
   * `max_runs`, zgoda na polecenie, `timeout_s`, `cwd` przez politykę ścieżek, limit aktywnych.
   */
  create(spec: CreateSpec, nowMs: number = floorToSecond(this.#clock.now())): CronJob {
    const command = textValue(spec.command);
    const message = textValue(spec.message);
    if ((command !== "") === (message !== ""))
      throw new ToolError("invalid_argument", "Provide exactly one of: command (bash command) or message (text for the session inbox).");
    if (command.length > this.#settings.maxCommand || message.length > this.#settings.maxText)
      throw new ToolError("invalid_argument", "A command may have up to " + this.#settings.maxCommand + " characters, a message up to " + this.#settings.maxText + ".");
    let parsed;
    let expiresMs: number | null = null;
    let firstMs: number;
    try {
      parsed = parseSchedule(spec.schedule, this.#settings);
      expiresMs = textValue(spec.expires) !== "" ? parseExpiry(spec.expires, nowMs) : null;
      firstMs = nextAfter(parsed, nowMs, this.#settings.searchDays);
    } catch (failure) {
      if (failure instanceof ScheduleError) throw new ToolError("invalid_argument", failure.message);
      throw failure;
    }
    const maxRuns = spec.max_runs === undefined || spec.max_runs === null ? null : integerValue(spec.max_runs);
    if (spec.max_runs !== undefined && spec.max_runs !== null && (maxRuns === null || maxRuns < 1 || maxRuns > this.#settings.maxRunsLimit))
      throw new ToolError("invalid_argument", "Field max_runs must be an integer from 1 to " + this.#settings.maxRunsLimit + ".");
    if (command !== "" && spec.confirm_command !== true)
      throw new ToolError("invalid_argument", "A bash command in a cron job requires explicit consent: set confirm_command=true. " +
        "The cron command does not pass through hooks at execution time, and the job keeps running after the session lock state changes.");
    let action: CronAction;
    if (command !== "") {
      const timeout = spec.timeout_s === undefined || spec.timeout_s === null ? null : integerValue(spec.timeout_s);
      if (spec.timeout_s !== undefined && spec.timeout_s !== null && (timeout === null || timeout < 1 || timeout > this.#settings.maxTimeoutS))
        throw new ToolError("invalid_argument", "Field timeout_s must be an integer from 1 to " + this.#settings.maxTimeoutS + ".");
      action = { type: "bash", command, timeout_s: timeout ?? this.#settings.timeoutS, confirmed: true };
      if (textValue(spec.cwd) !== "") action.cwd = this.#guard("read", textValue(spec.cwd), "CronCreate");
    } else {
      action = { type: "message", text: message };
    }
    const job = this.#store.transaction((document) => {
      if (document.active().length >= this.#settings.maxJobs)
        throw new ToolError("limit", "The limit of active cron jobs (" + this.#settings.maxJobs + ") has been reached; remove unneeded jobs with CronDelete.");
      const created: CronJob = {
        id: document.nextId(), name: textValue(spec.name).slice(0, this.#settings.maxName), schedule: parsed.text, action,
        state: "active", created: formatTime(nowMs), next_run: formatTime(firstMs), last_run: "", runs: 0,
        max_runs: maxRuns, expires: expiresMs === null ? "" : formatTime(expiresMs),
      };
      document.jobs.push(created);
      return created;
    });
    safeAudit(this.#sink, { event: "cron_create", tool: "CronCreate", job: job.id, action: action.type });
    return { ...job };
  }

  /** Wykaz zadań: `all` zwraca wszystkie, inny filtr zawęża do jednego stanu. */
  list(state: ListFilter = "all"): CronJob[] {
    const jobs = this.#store.snapshot();
    return state === "all" ? jobs : jobs.filter((job) => job.state === state);
  }

  /** Usuwa zadanie po identyfikatorze, kończy jego procesy i zapisuje audyt; brak → `not_found`. */
  delete(jobId: string): CronJob {
    const job = this.#store.transaction((document) => {
      const found = document.find(jobId);
      if (found === undefined) throw new ToolError("not_found", "Cron job " + jobId + " was not found.");
      document.jobs.splice(document.jobs.indexOf(found), 1);
      return found;
    });
    this.#actions.terminateJob(jobId);
    safeAudit(this.#sink, { event: "cron_delete", tool: "CronDelete", job: jobId });
    return job;
  }
}

export { CronJobs, actionText, integerValue };
export type { CreateSpec, ListFilter };
