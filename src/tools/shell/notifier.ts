// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Błędy menedżera zadań, sygnał budzący, sygnały do grup.

import type { Clock } from "../../shared/index.ts";

class JobNotFound extends Error {
  constructor(jobId: string) {
    super("job " + jobId + " not found");
    this.name = "JobNotFound";
  }
}

class JobLimit extends Error {
  constructor(limit: number) {
    super(limit + " background jobs are already running (limit DANACO_TOOLS_SHELL_JOBS_MAX).");
    this.name = "JobLimit";
  }
}

/** Jednorazowy sygnał budzący czekających. */
class Notifier {
  #set = false;
  #waiters: Array<() => void> = [];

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

/** Pomija błąd działania. */
function swallow(action: () => void): void {
  try {
    action();
  } catch {
    return;
  }
}

function killGroup(pgid: number, number: number): void {
  swallow(() => process.kill(-pgid, number));
}

export { JobNotFound, JobLimit, Notifier, swallow, killGroup };
