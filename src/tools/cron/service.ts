// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł usługi cron. Odpowiada za złożenie magazynu, akcji, operacji na zadaniach i wykonawcy
// dla jednego katalogu sesji z przekazanym środowiskiem, zegarem, ujściem zdarzeń i polityką
// ścieżek.

import type { EnvSource } from "../../config/index.ts";
import { systemClock } from "../../shared/index.ts";
import type { Clock } from "../../shared/index.ts";
import { CronActions } from "./actions.ts";
import { defaultPathGuard } from "./guard.ts";
import type { PathGuard } from "./guard.ts";
import { CronJobs } from "./jobs.ts";
import { CronScheduler } from "./scheduler.ts";
import { readCronSettings } from "./settings.ts";
import type { CronSettings } from "./settings.ts";
import { silentSink } from "./sink.ts";
import type { CronSink } from "./sink.ts";
import { CronStore } from "./store.ts";

// --- Opcje usługi ---
/**
 * Opcje budowy usługi. Środowisko i katalog roboczy są obowiązkowe (pochodzą z kontekstu
 * wywołania); brakujący zegar jest systemowy, brakujące ujście puste.
 */
interface CronServiceOptions {
  sessionDir: string;
  env: EnvSource;
  cwd: string;
  clock?: Clock;
  sink?: CronSink;
  guard?: PathGuard;
  settings?: CronSettings;
}

// --- Usługa ---
/** Zestaw składników podsystemu cron dla jednej sesji. */
interface CronService {
  settings: CronSettings;
  clock: Clock;
  sink: CronSink;
  store: CronStore;
  actions: CronActions;
  jobs: CronJobs;
  scheduler: CronScheduler;
}

/** Składa usługę cron: magazyn, akcje, operacje i wykonawca na wspólnych ustawieniach i zegarze. */
function createCronService(options: CronServiceOptions): CronService {
  const settings = options.settings ?? readCronSettings(options.env);
  const clock = options.clock ?? systemClock;
  const sink = options.sink ?? silentSink;
  const guard = options.guard ?? defaultPathGuard(settings.protectedRoots, options.cwd);
  const store = new CronStore(options.sessionDir, settings, () => clock.now());
  const actions = new CronActions(store, settings, clock, sink, guard, options.env);
  const jobs = new CronJobs(store, actions, settings, clock, sink, guard);
  const scheduler = new CronScheduler(store, actions, settings, clock, sink);
  return { settings, clock, sink, store, actions, jobs, scheduler };
}

export { createCronService };
export type { CronService, CronServiceOptions };
