// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/guard/schedule.ts
// Responsibility:   Moduł schedule.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { ToolError } from "../../core/index.ts";
import type { AssistantId } from "../shared/profile.ts";
import { AREA } from "../shared/settings.ts";
import type { GuardStore } from "./store.ts";

interface ScheduleEntry {
  id: string;
  name: string;
  every_min: number;
}

/** Wąski interfejs harmonogramu; adapter do narzędzi programu cron łączy integrator. Każde uruchomienie wpisu integrator zgłasza przez `Wiring.fire(name)`. */
interface GuardSchedule {
  create(entry: { name: string; every_min: number }): ScheduleEntry | Promise<ScheduleEntry>;
  remove(id: string): void | Promise<void>;
  list(): ScheduleEntry[] | Promise<ScheduleEntry[]>;
}

interface KeeperOptions {
  schedule: GuardSchedule | null;
  store: GuardStore;
  window: AssistantId;
}

const MISSING_CODE = "schedule_missing";

function scheduleName(window: AssistantId): string {
  return AREA + "-" + window;
}

function missingSchedule(): ToolError {
  return new ToolError(MISSING_CODE, "Harmonogram nie jest podłączony; ocena okresowa jest niedostępna.", "Asystent pozostaje przy dotychczasowym sposobie uruchamiania ocen.");
}

/** Utrzymuje najwyżej jeden wpis harmonogramu asystenta; zmiany wykonuje pojedynczo, bez oczekiwania blokującego. */
class ScheduleKeeper {
  readonly #options: KeeperOptions;
  readonly #name: string;
  #tail: Promise<unknown> = Promise.resolve();

  constructor(options: KeeperOptions) {
    this.#options = options;
    this.#name = scheduleName(options.window);
  }

  get connected(): boolean {
    return this.#options.schedule !== null;
  }

  /** Doprowadza harmonogram do stanu żądanego: odstęp w minutach albo `null` (brak wpisu). */
  apply(everyMin: number | null): Promise<ScheduleEntry | null> {
    const run = this.#tail.then(() => this.#apply(everyMin));
    this.#tail = run.catch(() => undefined);
    return run;
  }

  async #apply(everyMin: number | null): Promise<ScheduleEntry | null> {
    const { schedule, store } = this.#options;
    if (schedule === null) {
      if (everyMin !== null) throw missingSchedule();
      return null;
    }
    const own = (await schedule.list()).filter((entry) => entry.name === this.#name);
    const kept = everyMin === null ? null : (own.find((entry) => entry.every_min === everyMin) ?? (await schedule.create({ name: this.#name, every_min: everyMin })));
    for (const entry of own) if (entry.id !== kept?.id) await schedule.remove(entry.id);
    const held = store.read().schedule ?? null;
    if ((held?.id ?? null) !== (kept?.id ?? null)) await store.updateAsync((state) => void (state.schedule = kept === null ? null : { id: kept.id, name: kept.name, every_min: kept.every_min }));
    return kept;
  }
}

export { MISSING_CODE, ScheduleKeeper, missingSchedule, scheduleName };
export type { ScheduleEntry, GuardSchedule, KeeperOptions };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
