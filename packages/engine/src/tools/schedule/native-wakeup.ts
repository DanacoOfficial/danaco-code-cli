// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/schedule/native-wakeup.ts
// Responsibility:   Moduł native-wakeup.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: tools/schedule/native-wakeup — wykonawca wybudzeń na harmonogramie natywnym.
 *
 * Odpowiedzialność: moduł wykonuje wybudzenia narzędzia ScheduleWakeup na harmonogramie natywnym;
 * wybudzenie czasowe jest jednorazowym przypomnieniem tworzonym narzędziem CronCreate.
 *
 * Zależności: moduł korzysta z magazynu zadań harmonogramu natywnego oraz z typów narzędzi Code CLI.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { CronStore, statusOf } from "../native/cron/store.ts";
import type { TaskDefinition } from "../native/cron/store.ts";
import type { Receipt } from "../native/core/index.ts";
import { nativeSessions } from "../native-adapter/session.ts";
import type { NativeSession, NativeSessions } from "../native-adapter/session.ts";
import { expandAutonomousLoop } from "../../engine/autonomous-loop.ts";
import { ToolError } from "../tool.ts";
import type { ToolContext } from "../tool.ts";
import type { ScheduleHandle, ScheduleRequest } from "../../agents/shared-types.ts";
import { InMemoryWakeupScheduler } from "./schedule-wakeup.ts";
import type { WakeupResolver, WakeupScheduler } from "./schedule-wakeup.ts";

const CRON_AREA = "cron";
/**
 * Nazwa zadania harmonogramu natywnego, którą oznaczane są wybudzenia.
 */
const WAKEUP_NAME = "wakeup";
const MESSAGE_MAX_CHARS = 4000;
const DEFAULT_MESSAGE = "Wybudzenie sesji zaplanowane narzędziem ScheduleWakeup.";
/** Utworzenie i usunięcie wybudzenia zgłasza się w kontekście wyłącznie przy błędzie; termin doręcza samo przypomnienie. */
const QUIET = { delivery: "error", definition: false } as const;

function accepted(receipt: Receipt): string {
  if (receipt.accepted && receipt.id !== null) return receipt.id;
  throw new ToolError("schedule_rejected", receipt.error?.message ?? receipt.text, receipt.error?.hint);
}

function messageOf(request: ScheduleRequest): string {
  const text = (request.prompt ?? "").trim() || (request.routine ?? "").trim() || DEFAULT_MESSAGE;
  // Preludium trybu autonomicznego dochodzi po przycięciu treści, aby limit nie uciął instrukcji systemowych.
  return expandAutonomousLoop(text.slice(0, MESSAGE_MAX_CHARS));
}

/** Wybudzenia czasowe prowadzi harmonogram natywny; zdarzenia nie mają terminu i pozostają u wykonawcy pamięciowego. */
class NativeCronWakeupScheduler implements WakeupScheduler {
  readonly #session: NativeSession;
  readonly #events: WakeupScheduler;
  readonly #now: () => number;

  constructor(session: NativeSession, now: () => number = Date.now) {
    this.#session = session;
    this.#events = new InMemoryWakeupScheduler(now);
    this.#now = now;
  }

  #pending(): TaskDefinition[] {
    const store = new CronStore(this.#session.native.executor.session.area(CRON_AREA));
    const now = this.#now();
    return store.list().filter((task) => task.name === WAKEUP_NAME && task.message !== null && statusOf(task, store.runtime(task.id), now) === "active");
  }

  async schedule(request: ScheduleRequest): Promise<ScheduleHandle> {
    if (request.trigger.kind !== "time") return this.#events.schedule(request);
    const input = { at: new Date(request.trigger.atMs).toISOString(), message: messageOf(request), name: WAKEUP_NAME };
    const id = accepted(this.#session.native.executor.submit("CronCreate", input, QUIET));
    return { id, trigger: request.trigger, createdAt: this.#now() };
  }

  async cancelAll(): Promise<number> {
    const pending = this.#pending();
    for (const task of pending) accepted(this.#session.native.executor.submit("CronDelete", { id: task.id }, QUIET));
    return pending.length + (await this.#events.cancelAll());
  }

  async list(): Promise<ScheduleHandle[]> {
    const timed = this.#pending().map((task): ScheduleHandle => ({ id: task.id, trigger: { kind: "time", atMs: task.at ?? 0 }, createdAt: task.created_at }));
    return [...timed, ...(await this.#events.list())];
  }
}

/** Jeden wykonawca na katalog sesji; sesja narzędzi natywnych powstaje przy pierwszym wybudzeniu. */
function nativeWakeupResolver(sessions: NativeSessions = nativeSessions, now: () => number = Date.now): WakeupResolver {
  const bySession = new Map<string, WakeupScheduler>();
  return (context: ToolContext) => {
    const existing = bySession.get(context.session.dir);
    if (existing !== undefined) return existing;
    const created = new NativeCronWakeupScheduler(sessions.for(context), now);
    bySession.set(context.session.dir, created);
    return created;
  };
}

export { NativeCronWakeupScheduler, nativeWakeupResolver, WAKEUP_NAME };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
