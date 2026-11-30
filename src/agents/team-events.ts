// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// Danaco Code — moduł agents/team-events.
//
// Odpowiedzialność: moduł definiuje zdarzenia zespołu, to jest bezczynność współpracownika oraz
// zakończenie zadania, i udostępnia szynę rozsyłającą je do obserwatorów oraz opcjonalny mostek
// przekazujący zdarzenie zakończenia zadania do warstwy hooków.
//
// Zależności: typy zdarzenia zespołu z modułu agents/shared-types.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import type { TeamEvent, TeamEventKind } from "./shared-types.ts";

/**
 * Tworzy zdarzenie bezczynności współpracownika.
 *
 * @param agent Nazwa współpracownika, którego dotyczy zdarzenie.
 * @param at Znacznik czasu wystąpienia bezczynności.
 * @returns Zdarzenie zespołu rodzaju TeammateIdle.
 */
function teammateIdle(agent: string, at: number): TeamEvent {
  return { kind: "TeammateIdle", agent, at };
}

/**
 * Tworzy zdarzenie zakończenia zadania przez współpracownika.
 *
 * @param agent Nazwa współpracownika, który zakończył zadanie.
 * @param taskId Identyfikator zakończonego zadania.
 * @param at Znacznik czasu zakończenia zadania.
 * @returns Zdarzenie zespołu rodzaju TaskCompleted.
 */
function taskCompleted(agent: string, taskId: string, at: number): TeamEvent {
  return { kind: "TaskCompleted", agent, taskId, at };
}

/** Słuchacz zdarzeń zespołu wywoływany z pojedynczym zdarzeniem. */
type TeamEventListener = (event: TeamEvent) => void;

/**
 * Szyna zdarzeń zespołu utrzymująca słuchaczy według rodzaju zdarzenia oraz słuchaczy wszystkich
 * zdarzeń, prowadząca ograniczony dziennik ostatnich zdarzeń i rozsyłająca zdarzenia do słuchaczy.
 */
class TeamEventBus {
  readonly #byKind = new Map<TeamEventKind, Set<TeamEventListener>>();
  readonly #any = new Set<TeamEventListener>();
  readonly #log: TeamEvent[] = [];
  readonly #logLimit: number;

  constructor(options: { logLimit?: number } = {}) {
    this.#logLimit = options.logLimit ?? 200;
  }

  /**
   * Rejestruje słuchacza zdarzeń określonego rodzaju.
   *
   * @param kind Rodzaj zdarzeń, których dotyczy słuchacz.
   * @param listener Słuchacz wywoływany przy zdarzeniach danego rodzaju.
   * @returns Funkcja wyrejestrowująca słuchacza.
   * @remarks Metoda modyfikuje wewnętrzny zbiór słuchaczy.
   */
  on(kind: TeamEventKind, listener: TeamEventListener): () => void {
    const set = this.#byKind.get(kind) ?? new Set<TeamEventListener>();
    set.add(listener);
    this.#byKind.set(kind, set);
    return () => set.delete(listener);
  }

  /**
   * Rejestruje słuchacza wywoływanego przy każdym zdarzeniu niezależnie od rodzaju.
   *
   * @param listener Słuchacz wywoływany przy wszystkich zdarzeniach.
   * @returns Funkcja wyrejestrowująca słuchacza.
   * @remarks Metoda modyfikuje wewnętrzny zbiór słuchaczy.
   */
  onAny(listener: TeamEventListener): () => void {
    this.#any.add(listener);
    return () => this.#any.delete(listener);
  }

  /**
   * Zapisuje zdarzenie w dzienniku i rozsyła je do słuchaczy odpowiedniego rodzaju oraz słuchaczy
   * wszystkich zdarzeń.
   *
   * @param event Zdarzenie zespołu do rozesłania.
   * @remarks Metoda modyfikuje dziennik zdarzeń i wywołuje zarejestrowanych słuchaczy.
   */
  emit(event: TeamEvent): void {
    this.#log.push(event);
    if (this.#log.length > this.#logLimit) this.#log.splice(0, this.#log.length - this.#logLimit);
    for (const listener of this.#byKind.get(event.kind) ?? []) listener(event);
    for (const listener of this.#any) listener(event);
  }

  /**
   * Zwraca ostatnie zdarzenia z dziennika.
   *
   * @param limit Opcjonalna liczba ostatnich zdarzeń; brak wartości zwraca cały dziennik, a wartość
   *   niedodatnia zwraca listę pustą.
   * @returns Nowa tablica ostatnich zdarzeń.
   */
  recent(limit?: number): TeamEvent[] {
    if (limit === undefined) return [...this.#log];
    return limit > 0 ? this.#log.slice(-limit) : [];
  }
}

/**
 * Port warstwy hooków przyjmujący zdarzenie zakończenia zadania. Zdarzenie bezczynności
 * współpracownika nie ma odpowiednika w warstwie hooków, dlatego przekazywane jest wyłącznie
 * zdarzenie zakończenia zadania.
 */
interface HookEventPort {
  emitTaskEvent(kind: "TaskCompleted", payload: { agent: string; taskId: string; at: number }): void;
}

/**
 * Podłącza mostek przekazujący zdarzenia zakończenia zadania z szyny zespołu do portu hooków.
 *
 * @param bus Szyna zdarzeń zespołu, z której pobierane są zdarzenia.
 * @param port Port warstwy hooków odbierający zdarzenia zakończenia zadania.
 * @returns Funkcja odłączająca mostek.
 * @remarks Metoda rejestruje słuchacza na szynie zdarzeń.
 */
function forwardToHook(bus: TeamEventBus, port: HookEventPort): () => void {
  return bus.on("TaskCompleted", (event) => {
    if (event.taskId !== undefined) port.emitTaskEvent("TaskCompleted", { agent: event.agent, taskId: event.taskId, at: event.at });
  });
}

export { teammateIdle, taskCompleted, TeamEventBus, forwardToHook };
export type { TeamEventListener, HookEventPort };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
