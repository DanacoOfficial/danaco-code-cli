// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/guard/simulator.ts
// Responsibility:   Moduł simulator.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { Clock } from "../../core/index.ts";
import type { MainEvent, MainListener, MainSessionStream } from "./events.ts";
import type { ControlMeta, MainControl } from "./intervention.ts";
import type { GuardSchedule, ScheduleEntry } from "./schedule.ts";

/** To czynność sterowania zarejestrowana przez symulator wraz z chwilą względem zdarzeń sesji głównej. */
interface ControlRecord {
  kind: "message" | "stop_turn" | "stop_background";
  text: string;
  meta: ControlMeta;
  /** To numer ostatniego zdarzenia wyemitowanego przed czynnością; 0 przed pierwszym zdarzeniem. */
  after_seq: number;
  during_turn: number | null;
}

type CallOptions = Pick<MainEvent, "command" | "side_effects" | "paths">;

/** To symulator sesji głównej do testów: strumień zdarzeń tury, sygnał końca tury i rejestr sterowania. */
class MainSessionSimulator implements MainSessionStream, MainControl {
  readonly events: MainEvent[] = [];
  readonly controls: ControlRecord[] = [];
  readonly #clock: Clock;
  readonly #listeners = new Set<MainListener>();
  #seq = 0;
  #turn = 0;
  #open = false;
  #calls = 0;

  constructor(clock: Clock) {
    this.#clock = clock;
  }

  get turn(): number {
    return this.#turn;
  }

  get running(): boolean {
    return this.#open;
  }

  subscribe(listener: MainListener): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  /** Emituje zdarzenie synchronicznie do wszystkich odbiorców i zwraca je po doręczeniu. */
  emit(partial: Omit<MainEvent, "seq" | "at" | "turn">): MainEvent {
    this.#seq += 1;
    const event: MainEvent = { ...partial, seq: this.#seq, at: this.#clock.now(), turn: this.#turn };
    this.events.push(event);
    for (const listener of this.#listeners) listener(event);
    return event;
  }

  /** Początek tury; z wiadomością Operatora emituje także zdarzenie `operator_message`. */
  startTurn(message?: string): number {
    this.#turn += 1;
    this.#open = true;
    this.emit({ kind: "turn_start" });
    if (message !== undefined) this.emit({ kind: "operator_message", text: message });
    return this.#turn;
  }

  operatorMessage(text: string): MainEvent {
    return this.emit({ kind: "operator_message", text });
  }

  toolCall(tool: string, input: Record<string, unknown> = {}, options: CallOptions = {}): MainEvent {
    this.#calls += 1;
    return this.emit({ kind: "tool_call", tool, input, call_id: "call-" + this.#calls, ...options });
  }

  toolResult(call: MainEvent, text: string, isError = false): MainEvent {
    return this.emit({
      kind: "tool_result",
      text,
      is_error: isError,
      ...(call.tool === undefined ? {} : { tool: call.tool }),
      ...(call.call_id === undefined ? {} : { call_id: call.call_id }),
      ...(call.side_effects === undefined ? {} : { side_effects: call.side_effects }),
    });
  }

  agentText(text: string): MainEvent {
    return this.emit({ kind: "agent_text", text });
  }

  /** To sygnał końca tury z raportem końcowym agenta głównego. */
  endTurn(report: string): MainEvent {
    const event = this.emit({ kind: "turn_end", text: report });
    this.#open = false;
    return event;
  }

  #control(kind: ControlRecord["kind"], text: string, meta: ControlMeta): void {
    this.controls.push({ kind, text, meta, after_seq: this.#seq, during_turn: this.#open ? this.#turn : null });
  }

  message(text: string, meta: ControlMeta): void {
    this.#control("message", text, meta);
  }

  stopTurn(reason: string, meta: ControlMeta): void {
    this.#control("stop_turn", reason, meta);
    this.#open = false;
  }

  stopBackground(reason: string, meta: ControlMeta): void {
    this.#control("stop_background", reason, meta);
  }

  of(kind: ControlRecord["kind"]): ControlRecord[] {
    return this.controls.filter((record) => record.kind === kind);
  }
}

/** To symulator harmonogramu do testów: wpisy okresowe odmierzane zegarem, każde uruchomienie zgłaszane funkcją `fire`. */
class ScheduleSimulator implements GuardSchedule {
  /** To zapis wywołań interfejsu w kolejności. */
  readonly calls: string[] = [];
  readonly #clock: Clock;
  readonly #entries = new Map<string, ScheduleEntry & { cancel(): void }>();
  #counter = 0;
  fire: (name: string) => void = () => undefined;
  /** Wartość true powoduje odrzucenie kolejnego utworzenia wpisu. */
  failing = false;

  constructor(clock: Clock) {
    this.#clock = clock;
  }

  #arm(entry: ScheduleEntry): () => void {
    return this.#clock.setTimeout(() => {
      const held = this.#entries.get(entry.id);
      if (held === undefined) return;
      held.cancel = this.#arm(entry);
      this.fire(entry.name);
    }, entry.every_min * 60_000);
  }

  async create(wanted: { name: string; every_min: number }): Promise<ScheduleEntry> {
    this.calls.push("create " + wanted.name + " " + wanted.every_min);
    if (this.failing) throw new Error("harmonogram odrzucił wpis");
    this.#counter += 1;
    const entry: ScheduleEntry = { id: "cron-" + this.#counter, name: wanted.name, every_min: wanted.every_min };
    this.#entries.set(entry.id, { ...entry, cancel: this.#arm(entry) });
    return entry;
  }

  async remove(id: string): Promise<void> {
    this.calls.push("remove " + id);
    this.#entries.get(id)?.cancel();
    this.#entries.delete(id);
  }

  async list(): Promise<ScheduleEntry[]> {
    return [...this.#entries.values()].map((entry) => ({ id: entry.id, name: entry.name, every_min: entry.every_min }));
  }
}

export { MainSessionSimulator, ScheduleSimulator };
export type { ControlRecord, CallOptions };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
