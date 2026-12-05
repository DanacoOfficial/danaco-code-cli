// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/guard/drivers.ts
// Responsibility:   Moduł drivers.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { EventQueue, isChangingEvent, trimmed } from "./events.ts";
import type { Batch, MainEvent } from "./events.ts";

/** To materiał jednej oceny: partia zdarzeń, a dla oceny po turze także numer tury i raport końcowy. */
interface Assignment {
  turn: number | null;
  batch: Batch;
  report: string | null;
  partial: boolean;
  /** To ocena okresowa: numery tur objętych materiałem od poprzedniej oceny. */
  turns?: number[];
}

interface DriverOptions {
  queueLimit: number;
  textLimit: number;
  /** Czy asystent czuwa; poza czuwaniem zdarzenia czekają na ocenę na żądanie. */
  active(): boolean;
  /** Ocena jednej partii albo tury; sterownik prowadzi najwyżej jedną naraz. */
  evaluate(assignment: Assignment): Promise<void>;
  onFailure(error: unknown, assignment: Assignment): void;
}

interface Driver {
  /** Przyjmuje zdarzenie sesji głównej; wraca od razu i niczego nie wstrzymuje. */
  accept(event: MainEvent): void;
  resume(): void;
  /** Materiał dla oceny na żądanie Operatora albo `null`, gdy nic nie czeka. */
  claim(): Assignment | null;
  drain(): MainEvent[];
  readonly busy: boolean;
  readonly pending: number;
  settled(): Promise<void>;
}

/** Wykonuje oceny pojedynczo; kolejną uruchamia po zakończeniu poprzedniej, poza stosem wywołania `accept`. */
class SerialPump {
  readonly #options: Pick<DriverOptions, "active" | "evaluate" | "onFailure">;
  readonly #next: () => Assignment | null;
  #busy = false;
  #scheduled = 0;
  #waiters: Array<() => void> = [];

  constructor(options: Pick<DriverOptions, "active" | "evaluate" | "onFailure">, next: () => Assignment | null) {
    this.#options = options;
    this.#next = next;
  }

  get busy(): boolean {
    return this.#busy;
  }

  schedule(): void {
    this.#scheduled += 1;
    queueMicrotask(() => {
      this.#scheduled -= 1;
      this.#run();
    });
  }

  #run(): void {
    if (this.#busy) return;
    const assignment = this.#active() ? this.#next() : null;
    if (assignment === null) {
      if (this.#scheduled === 0) for (const waiter of this.#waiters.splice(0)) waiter();
      return;
    }
    this.#busy = true;
    let running: Promise<void>;
    try {
      running = this.#options.evaluate(assignment);
    } catch (error) {
      running = Promise.reject(error);
    }
    running
      .catch((error: unknown) => this.#options.onFailure(error, assignment))
      .finally(() => {
        this.#busy = false;
        this.#run();
      });
  }

  /** Błąd odczytu trybu nie przerywa pracy: ocena jest pomijana do następnego zdarzenia. */
  #active(): boolean {
    try {
      return this.#options.active();
    } catch {
      return false;
    }
  }

  settled(): Promise<void> {
    if (!this.#busy && this.#scheduled === 0) return Promise.resolve();
    return new Promise((resolve) => this.#waiters.push(resolve));
  }
}

/** Sterownik równoległy z turą: kolejna partia obejmuje wszystko, co napłynęło w trakcie poprzedniej oceny. */
class ParallelDriver implements Driver {
  readonly #options: DriverOptions;
  readonly #queue: EventQueue;
  readonly #pump: SerialPump;
  #changing = 0;

  constructor(options: DriverOptions) {
    this.#options = options;
    this.#queue = new EventQueue(options.queueLimit);
    this.#pump = new SerialPump(options, () => this.#take());
  }

  get busy(): boolean {
    return this.#pump.busy;
  }

  get pending(): number {
    return this.#queue.size;
  }

  accept(event: MainEvent): void {
    this.#queue.push(trimmed(event, this.#options.textLimit));
    if (isChangingEvent(event)) this.#changing += 1;
    this.#pump.schedule();
  }

  resume(): void {
    this.#pump.schedule();
  }

  /** Partia powstaje dopiero, gdy w kolejce jest zdarzenie inne niż odczyt; same odczyty nie uruchamiają modelu. */
  #take(): Assignment | null {
    return this.#changing === 0 ? null : this.claim();
  }

  claim(): Assignment | null {
    if (this.#queue.size === 0 && this.#queue.summarized === 0) return null;
    this.#changing = 0;
    return { turn: null, batch: this.#queue.take(), report: null, partial: false };
  }

  drain(): MainEvent[] {
    this.#changing = 0;
    return this.#queue.take().events;
  }

  settled(): Promise<void> {
    return this.#pump.settled();
  }
}

/** To opcje sterownika po turze: limit tur czekających poza czuwaniem i zgłoszenie tury porzuconej. */
interface TurnOptions extends DriverOptions {
  turnsKeep: number;
  onDrop?(dropped: Assignment): void;
}

/** Sterownik po zakończonej turze: ocenia całe tury w kolejności ich zakończenia. */
class TurnEndDriver implements Driver {
  readonly #options: TurnOptions;
  readonly #pump: SerialPump;
  #current: EventQueue;
  #turns: Assignment[] = [];

  constructor(options: TurnOptions) {
    this.#options = options;
    this.#current = new EventQueue(options.queueLimit);
    this.#pump = new SerialPump(options, () => this.#turns.shift() ?? null);
  }

  get busy(): boolean {
    return this.#pump.busy;
  }

  get pending(): number {
    return this.#turns.length;
  }

  accept(event: MainEvent): void {
    this.#current.push(trimmed(event, this.#options.textLimit));
    if (event.kind !== "turn_end") return;
    this.#turns.push({ turn: event.turn, batch: this.#current.take(), report: event.text ?? "", partial: false });
    if (!this.#options.active()) for (const dropped of this.#turns.splice(0, Math.max(0, this.#turns.length - this.#options.turnsKeep))) this.#options.onDrop?.(dropped);
    this.#pump.schedule();
  }

  resume(): void {
    this.#pump.schedule();
  }

  claim(): Assignment | null {
    const finished = this.#turns.shift();
    if (finished !== undefined) return finished;
    if (this.#current.size === 0 && this.#current.summarized === 0) return null;
    return { turn: null, batch: this.#current.take(), report: null, partial: true };
  }

  drain(): MainEvent[] {
    const events = [...this.#turns.flatMap((item) => item.batch.events), ...this.#current.take().events];
    this.#turns = [];
    return events;
  }

  settled(): Promise<void> {
    return this.#pump.settled();
  }
}

/** To materiał oceny okresowej: wszystko od poprzedniej oceny, także z kilku tur. */
function periodicAssignment(batch: Batch): Assignment {
  const turns = [...new Set(batch.events.map((event) => event.turn))].sort((left, right) => left - right);
  const last = batch.events.at(-1);
  const ended = batch.events.findLast((event) => event.kind === "turn_end");
  return { turn: null, batch, report: ended?.text ?? null, partial: last?.kind !== "turn_end", turns };
}

/** Sterownik okresowy: sygnał harmonogramu zleca ocenę wszystkiego, co zaszło od poprzedniej oceny. */
class PeriodicDriver implements Driver {
  readonly #options: DriverOptions;
  readonly #queue: EventQueue;
  readonly #pump: SerialPump;
  #due = false;

  constructor(options: DriverOptions) {
    this.#options = options;
    this.#queue = new EventQueue(options.queueLimit);
    this.#pump = new SerialPump(options, () => this.#take());
  }

  get busy(): boolean {
    return this.#pump.busy;
  }

  get pending(): number {
    return this.#queue.size;
  }

  accept(event: MainEvent): void {
    this.#queue.push(trimmed(event, this.#options.textLimit));
  }

  /** Sygnał harmonogramu; w trakcie oceny zostaje zapamiętany do jej zakończenia. */
  tick(): void {
    this.#due = true;
    this.#pump.schedule();
  }

  resume(): void {
    this.#pump.schedule();
  }

  #take(): Assignment | null {
    if (!this.#due) return null;
    this.#due = false;
    return this.claim();
  }

  claim(): Assignment | null {
    if (this.#queue.size === 0 && this.#queue.summarized === 0) return null;
    return periodicAssignment(this.#queue.take());
  }

  drain(): MainEvent[] {
    this.#due = false;
    return this.#queue.take().events;
  }

  settled(): Promise<void> {
    return this.#pump.settled();
  }
}

export { ParallelDriver, TurnEndDriver, PeriodicDriver, periodicAssignment };
export type { Assignment, DriverOptions, Driver };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
