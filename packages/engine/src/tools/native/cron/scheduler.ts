// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/cron/scheduler.ts
// Responsibility:   moduł uzgadnia rekordy zadań odroczonych ze stanem zadań, rozstrzyga terminy zgłaszane przez zegar, ustawia oraz odwołuje terminy uruchomień i wyznacza tryb doręczania wyników, opierając się na mechanizmie zadań odroczonych rdzenia zamiast prowadzić własne odliczanie.
// Dependencies:     moduł korzysta z odczytu katalogu systemu plików, z typów oraz funkcji pomocniczych rdzenia narzędzi, a także z modułów schedule, settings i store programu harmonogramu.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { readdirSync } from "node:fs";
import { errorText } from "../core/index.ts";
import type { Clock, DeliveryMode, EnvSource, ToolContext, WorkControl } from "../core/index.ts";
import { nextAfter, parseSchedule } from "./schedule.ts";
import { readCronSettings } from "./settings.ts";
import type { CronSettings } from "./settings.ts";
import { CronStore, statusOf } from "./store.ts";
import type { TaskDefinition, TaskRuntime } from "./store.ts";

/** Nazwa narzędzia, w imieniu którego zegar Code CLI zgłasza uruchomienia zadań harmonogramu. */
const RUN_TOOL = "CronCreate";
/** To nazwa polecenia narzędzia odpowiadającego ręcznemu uruchomieniu zadania. */
const RUN_COMMAND = "run";
/** To nazwa polecenia narzędzia odpowiadającego terminowi zgłoszonemu przez zegar. */
const TICK_COMMAND = "tick";
const AREA = "cron";
const TASK_RECORD = /^cron-[0-9]+$/;
const RECORD_FILE = /^(cron-[0-9]+)\.json$/;
const DEFERRED_DIRECTORY = "deferred";

/** To zadanie odczytane z magazynu wraz z jego bieżącym stanem wykonania. */
interface LoadedTask {
  definition: TaskDefinition;
  runtime: TaskRuntime;
}

/** To rozstrzygnięcie terminu: uruchomienie albo pominięcie z przyczyną. */
interface TickDecision {
  launch: boolean;
  reason: string;
}

/**
 * Harmonogram sesji na zadaniach odroczonych rdzenia: każde zadanie aktywne ma rekord `cron-N`,
 * którego wywołaniem jest `CronCreate` z `action=tick`. Program nie prowadzi własnego odliczania.
 */
class Scheduler {
  readonly store: CronStore;
  readonly settings: CronSettings;
  /** Zadania aktywne, którym uzgodnienie nie zdołało ustawić terminu, z przyczyną. */
  readonly unarmed: string[] = [];
  /** To zadania sesji odczytane przy ostatnim uzgodnieniu. */
  tasks: LoadedTask[] = [];
  readonly #context: ToolContext;

  constructor(context: ToolContext) {
    this.#context = context;
    this.store = new CronStore(context.session.area(AREA));
    this.settings = readCronSettings(context.env);
  }

  /** To liczba zadań aktywnych oraz wstrzymanych, uwzględniana wobec limitu zadań Operatora. */
  get live(): number {
    const now = this.#context.clock.now();
    return this.tasks.filter((task) => ["active", "paused"].includes(statusOf(task.definition, task.runtime, now))).length;
  }

  /** Zwraca zadanie o podanym identyfikatorze z wczytanego zbioru albo `undefined`, gdy go w nim nie ma. */
  task(id: string): LoadedTask | undefined {
    return this.tasks.find((task) => task.definition.id === id);
  }

  /** Zwraca stan wykonania zadania z wczytanego zbioru, a w razie jego braku odczytuje go z magazynu. */
  runtimeOf(id: string): TaskRuntime {
    return this.task(id)?.runtime ?? this.store.runtime(id);
  }

  /** Uruchomienie trwa, gdy wskazane zadanie w tle istnieje i nie jest zakończone. */
  isRunning(runtime: TaskRuntime): boolean {
    if (runtime.running === null || runtime.running === this.#context.call.id) return false;
    const record = this.#context.work.get(runtime.running);
    return record !== undefined && (record.state === "queued" || record.state === "running");
  }

  /** Wyznacza pierwszy termin zadania: najbliższy termin harmonogramu albo chwilę zadania jednorazowego. */
  first(definition: TaskDefinition, now: number): number | null {
    if (definition.schedule === null) return definition.at;
    return nextAfter(parseSchedule(definition.schedule, 1), now);
  }

  /** Ustawia rekord zadania odroczonego na najbliższy termin albo usuwa go, gdy terminu nie ma. */
  arm(definition: TaskDefinition, runtime: TaskRuntime, now: number): void {
    const due = runtime.queued && !this.isRunning(runtime) ? now : runtime.next_run;
    if (due === null || statusOf(definition, runtime, now) !== "active") {
      this.disarm(definition.id);
      return;
    }
    const limit = definition.run_max_chars ?? null;
    this.#context.deferred.set({
      name: definition.id,
      delayMs: Math.max(0, Math.round(due - now)),
      everyMs: Math.max(this.#context.settings.deferredMinIntervalMs, this.settings.retryS * 1000),
      tool: RUN_TOOL,
      input: { action: TICK_COMMAND, id: definition.id, ...(limit === null ? {} : { max_chars: limit }) },
      delivery: deliveryOf(definition),
    });
  }

  /** Odwołuje rekord zadania odroczonego o podanym identyfikatorze, znosząc jego najbliższy termin. */
  disarm(id: string): void {
    this.#context.deferred.cancel(id);
  }

  /** Zleca natychmiastowe uruchomienie ręczne zadania poza jego terminami oraz poza limitem uruchomień. */
  runNow(id: string): void {
    this.#context.deferred.set({ name: id + ".run", delayMs: 0, tool: RUN_TOOL, input: { action: RUN_COMMAND, id } });
  }

  /** Uzgadnia rekordy odroczone ze stanem zadań: dodaje brakujące (zadanie przywrócone), usuwa zbędne. */
  sync(): void {
    const now = this.#context.clock.now();
    this.tasks = this.store.list().map((definition) => ({ definition, runtime: this.store.runtime(definition.id) }));
    if (this.tasks.length === 0) return;
    const armed = this.#armed();
    for (const { definition, runtime } of this.tasks) {
      const status = statusOf(definition, runtime, now);
      const present = armed.delete(definition.id);
      if (status === "active" && !present) this.#restore(definition, runtime, now);
      if (status !== "active" && present) this.disarm(definition.id);
    }
    for (const orphan of armed) this.disarm(orphan);
  }

  /** Rozstrzyga termin zgłoszony przez zegar; zmienia i zapisuje stan zadania oraz ustawia następny termin. */
  decide(definition: TaskDefinition, runtime: TaskRuntime, now: number): TickDecision {
    const status = statusOf(definition, runtime, now);
    if (status !== "active") return this.#skip(definition, runtime, now, "stan " + status);
    if (runtime.queued && !this.isRunning(runtime)) {
      runtime.queued = false;
      return this.#launch(definition, runtime, now);
    }
    const scheduled = runtime.next_run;
    if (scheduled === null || scheduled > now) return this.#skip(definition, runtime, now, "termin jeszcze nie nadszedł");
    runtime.next_run = this.#following(definition, scheduled, now);
    if (now - scheduled > this.settings.misfireS * 1000) {
      runtime.skipped += 1;
      if (runtime.next_run === null) runtime.ended = "expired";
      return this.#skip(definition, runtime, now, "termin spóźniony ponad " + this.settings.misfireS + " s");
    }
    if (this.isRunning(runtime)) {
      if (definition.overlap === "queue") runtime.queued = true;
      else runtime.skipped += 1;
      return this.#skip(definition, runtime, now, "poprzednie uruchomienie trwa (" + runtime.running + ")");
    }
    return this.#launch(definition, runtime, now);
  }

  /** To nazwy rekordów odroczonych z układu sesji rdzenia; w razie niepowodzenia z jego wykazu. */
  #armed(): Set<string> {
    try {
      return new Set(readdirSync(this.#context.session.path(DEFERRED_DIRECTORY)).flatMap((file) => RECORD_FILE.exec(file)?.[1] ?? []));
    } catch {
      return new Set(this.#context.deferred.list().flatMap((record) => (TASK_RECORD.test(record.name) ? [record.name] : [])));
    }
  }

  #restore(definition: TaskDefinition, runtime: TaskRuntime, now: number): void {
    if (runtime.next_run === null && !runtime.queued) {
      runtime.next_run = this.first(definition, now);
      this.store.saveRuntime(definition.id, runtime);
    }
    try {
      this.arm(definition, runtime, now);
    } catch (failure) {
      this.unarmed.push(definition.id + ": " + errorText(failure));
    }
  }

  #following(definition: TaskDefinition, scheduled: number, now: number): number | null {
    if (definition.schedule === null) return null;
    const schedule = parseSchedule(definition.schedule, 1);
    const next = nextAfter(schedule, scheduled);
    return next > now ? next : nextAfter(schedule, now);
  }

  #skip(definition: TaskDefinition, runtime: TaskRuntime, now: number, reason: string): TickDecision {
    this.store.saveRuntime(definition.id, runtime);
    this.arm(definition, runtime, now);
    return { launch: false, reason };
  }

  #launch(definition: TaskDefinition, runtime: TaskRuntime, now: number): TickDecision {
    runtime.run_count += 1;
    if (runtime.next_run === null || (definition.max_runs !== null && runtime.run_count >= definition.max_runs)) {
      runtime.ended = "completed";
      runtime.next_run = null;
    }
    runtime.running = this.#context.call.id;
    this.store.saveRuntime(definition.id, runtime);
    this.arm(definition, runtime, now);
    return { launch: true, reason: "" };
  }
}

/** Tryb doręczania wywołań terminowych; przypomnienie wycisza wyłącznie `deliver=none`. */
function deliveryOf(definition: TaskDefinition): DeliveryMode {
  if (definition.deliver === "none") return "none";
  return definition.deliver === "error" && definition.command !== null ? "error" : "all";
}

/** Zwraca harmonogram sesji wywołania po uzgodnieniu rekordów odroczonych ze stanem zadań. */
function schedulerFor(context: ToolContext): Scheduler {
  const scheduler = new Scheduler(context);
  scheduler.sync();
  return scheduler;
}

export { Scheduler, schedulerFor, deliveryOf, RUN_TOOL, RUN_COMMAND, TICK_COMMAND };
export type { TickDecision, LoadedTask };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
