// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł funkcji wspólnych menedżera zadań. Odpowiada za błędy menedżera (brak zadania, limit
// zadań), jednorazowy sygnał budzący oczekujących oraz bezpieczne wysyłanie sygnałów do grup
// procesów.

import type { Clock } from "../../shared/index.ts";

// --- Błędy menedżera ---
/** Zadanie o podanym identyfikatorze nie istnieje w tej sesji. */
class JobNotFound extends Error {
  constructor(jobId: string) {
    super("job " + jobId + " not found");
    this.name = "JobNotFound";
  }
}

/** Liczba działających zadań w tle osiągnęła `JOBS_MAX`. */
class JobLimit extends Error {
  constructor(limit: number) {
    super(limit + " background jobs are already running (limit DANACO_TOOLS_SHELL_JOBS_MAX).");
    this.name = "JobLimit";
  }
}

// --- Sygnał zakończenia zadania budzący oczekujących ---
/** Jednorazowy sygnał: `set` budzi wszystkich czekających, `wait` czeka najwyżej podany czas. */
class Notifier {
  #set = false;
  #waiters: Array<() => void> = [];

  /** Ustawia sygnał i budzi wszystkich czekających. */
  set(): void {
    this.#set = true;
    const waiters = this.#waiters;
    this.#waiters = [];
    for (const wake of waiters) wake();
  }

  /** Czeka najwyżej `ms`; `true`, gdy sygnał został ustawiony. */
  wait(ms: number, clock: Clock): Promise<boolean> {
    if (this.#set) return Promise.resolve(true);
    return new Promise((resolve) => {
      const cancel = clock.setTimeout(() => {
        this.#waiters = this.#waiters.filter((item) => item !== wake);
        resolve(false);
      }, ms);
      const wake = (): void => {
        cancel();
        resolve(true);
      };
      this.#waiters.push(wake);
    });
  }
}

// --- Sygnały do procesów ---
/** Wykonuje działanie i pomija każdy błąd (sygnał do procesu, który już zakończył pracę). */
function swallow(action: () => void): void {
  try {
    action();
  } catch {
    return;
  }
}

/** Wysyła sygnał o numerze `number` całej grupie procesów; brak grupy jest pomijany. */
function killGroup(pgid: number, number: number): void {
  swallow(() => process.kill(-pgid, number));
}

export { JobNotFound, JobLimit, Notifier, swallow, killGroup };
