// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wykonawcy harmonogramu. Odpowiada za przejmowanie zadań z terminem pod transakcją
// magazynu, pomijanie terminów zaległych i nakładających się, uruchamianie akcji oraz pętlę
// obiegu odporną na wyjątki, z zatrzymaniem procesów poleceń przy wyjściu procesu.

import type { Clock } from "../../shared/index.ts";
import type { ClaimedJob, CronActions } from "./actions.ts";
import { RUN_TOOL } from "./actions.ts";
import { ScheduleError, nextAfter, parseSchedule } from "./schedule.ts";
import type { CronSettings } from "./settings.ts";
import { safeAudit, safeEvent } from "./sink.ts";
import type { CronSink } from "./sink.ts";
import type { CronJob, CronStore } from "./store.ts";
import { MS_PER_SECOND, floorToSecond, formatTime, parseTime } from "./time.ts";

// --- Wykonawca ---
/**
 * Wykonawca jednej sesji. `claimDue` zmienia stan zadań w magazynie i zwraca kopie do uruchomienia;
 * `runOnce` je uruchamia; `start`/`stop` sterują pętlą opartą na zegarze wstrzykniętym.
 */
class CronScheduler {
  readonly #store: CronStore;
  readonly #actions: CronActions;
  readonly #settings: CronSettings;
  readonly #clock: Clock;
  readonly #sink: CronSink;
  #cancelTick: (() => void) | null = null;
  #exitHandler: (() => void) | null = null;

  /** Wiąże wykonawcę z magazynem, akcjami, ustawieniami, zegarem i ujściem sesji. */
  constructor(store: CronStore, actions: CronActions, settings: CronSettings, clock: Clock, sink: CronSink) {
    this.#store = store;
    this.#actions = actions;
    this.#settings = settings;
    this.#clock = clock;
    this.#sink = sink;
  }

  /** Czy pętla obiegu działa. */
  get running(): boolean {
    return this.#cancelTick !== null;
  }

  /** Czy procedura sprzątania przy wyjściu procesu jest zarejestrowana. */
  get exitHandlerRegistered(): boolean {
    return this.#exitHandler !== null;
  }

  /** Okres obiegu w sekundach (ustawienie `TICK_S`, co najmniej 0,05). */
  tickSeconds(): number {
    return this.#settings.tickS;
  }

  /**
   * Aktualizuje jedno aktywne zadanie względem `nowMs`: wygasłe oznacza `expired`, przyszłe pomija,
   * spóźnione ponad tolerancję przelicza bez startu, w tolerancji przejmuje (licznik, terminy,
   * blokada nakładania dla bash). Zwraca kopię do uruchomienia albo `null`.
   */
  #claim(job: CronJob, nowMs: number): ClaimedJob | null {
    if (job.expires !== "" && parseTime(job.expires) <= nowMs) {
      job.state = "expired";
      return null;
    }
    const planned = parseTime(job.next_run);
    if (planned > nowMs) return null;
    const parsed = parseSchedule(job.schedule, this.#settings);
    if ((nowMs - planned) / MS_PER_SECOND > this.#settings.missedGraceS) {
      job.next_run = formatTime(nextAfter(parsed, nowMs, this.#settings.searchDays));
      return null;
    }
    const following = formatTime(nextAfter(parsed, nowMs, this.#settings.searchDays));
    const runs = Math.floor(Number(job.runs ?? 0)) + 1;
    const limit = job.max_runs ? Math.floor(Number(job.max_runs)) : 0;
    const bash = job.action.type === "bash";
    const lock = bash ? this.#actions.acquireRunLock(job.id) : null;
    job.next_run = following;
    if (bash && lock === null) {
      safeAudit(this.#sink, { event: "cron_skip_overlap", job: job.id });
      return null;
    }
    job.runs = runs;
    job.last_run = formatTime(nowMs);
    if (limit > 0 && runs >= limit) job.state = "completed";
    return { job: { ...job, action: { ...job.action } }, lock };
  }

  /**
   * Wyznacza zadania do uruchomienia pod transakcją. Zadanie z nieprawidłowymi danymi jest
   * oznaczane `expired` z audytem; nieudany zapis magazynu zwalnia zdobyte blokady i zgłasza błąd.
   */
  claimDue(nowMs: number): ClaimedJob[] {
    const due: ClaimedJob[] = [];
    try {
      this.#store.transaction((document) => {
        for (const job of document.active()) {
          let claimed: ClaimedJob | null;
          try {
            claimed = this.#claim(job, nowMs);
          } catch (failure) {
            if (!(failure instanceof ScheduleError || failure instanceof RangeError || failure instanceof TypeError)) throw failure;
            job.state = "expired";
            safeAudit(this.#sink, { event: "cron_invalid_job", job: job.id ?? "", error: failure.name });
            continue;
          }
          if (claimed !== null) due.push(claimed);
        }
      });
    } catch (failure) {
      for (const claimed of due) claimed.lock?.release();
      throw failure;
    }
    return due;
  }

  /** Jeden obieg: uruchamia przejęte zadania, zwraca ich liczbę; błąd akcji nie przerywa reszty. */
  runOnce(nowMs: number = floorToSecond(this.#clock.now())): number {
    let started = 0;
    for (const claimed of this.claimDue(nowMs)) {
      try {
        this.#actions.execute(claimed, nowMs);
        started += 1;
      } catch (failure) {
        claimed.lock?.release();
        const name = failure instanceof Error ? failure.name : "Error";
        safeAudit(this.#sink, { event: "cron_error", job: claimed.job.id, error: name });
        safeEvent(this.#sink, { kind: "process", tool: RUN_TOOL, state: "error", target: claimed.job.id, message: "Cron " + claimed.job.id + ": start error (" + name + ")", fields: { job: claimed.job.id } });
      }
    }
    return started;
  }

  /** Jeden krok pętli: obieg z pochłonięciem wyjątku i zaplanowanie następnego kroku. */
  #tick(): void {
    if (this.#cancelTick === null) return;
    try {
      this.runOnce();
    } catch (failure) {
      safeAudit(this.#sink, { event: "cron_loop_error", error: failure instanceof Error ? failure.name : "Error" });
    }
    if (this.#cancelTick !== null) this.#schedule();
  }

  /** Planuje następny krok pętli na zegarze wstrzykniętym, bez trzymania procesu przy życiu. */
  #schedule(): void {
    this.#cancelTick = this.#clock.setTimeout(() => this.#tick(), this.#settings.tickS * MS_PER_SECOND, { unref: true });
  }

  /** Uruchamia pętlę, jeśli nie działa, rejestruje sprzątanie przy wyjściu; `true` po starcie. */
  start(): boolean {
    if (this.#cancelTick !== null) return false;
    if (this.#exitHandler === null) {
      this.#exitHandler = () => {
        this.#actions.terminateAll();
      };
      process.once("exit", this.#exitHandler);
    }
    this.#schedule();
    return true;
  }

  /** Zatrzymuje pętlę i wyrejestrowuje sprzątanie przy wyjściu. */
  stop(): void {
    if (this.#cancelTick !== null) this.#cancelTick();
    this.#cancelTick = null;
    if (this.#exitHandler !== null) process.removeListener("exit", this.#exitHandler);
    this.#exitHandler = null;
  }
}

export { CronScheduler };
