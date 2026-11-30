// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: clock (sektor core Danaco Code).
// Odpowiedzialność: moduł udostępnia zegar sesji działający w trybie rzeczywistym, z możliwością
//   wstrzymania i wznowienia, albo w trybie wirtualnym, w którym czas oraz zegary jednorazowe
//   przesuwa wyłącznie wywołanie metody `advance`. Tryb wirtualny umożliwia deterministyczne testy
//   zależne od upływu czasu.
// Zależności: interfejs `Clock` z sektora współdzielonego oraz typ `ClockMode` z modułu
//   konfiguracji rdzenia.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { Clock } from "../shared/index.ts";
import type { ClockMode } from "./keys.ts";

/**
 * Zaplanowany zegar jednorazowy w trybie wirtualnym. Pole `id` zawiera unikatowy identyfikator
 * zegara, pole `at` wirtualny znacznik czasu uruchomienia, a pole `callback` funkcję wywoływaną
 * po osiągnięciu tego znacznika.
 */
interface ScheduledTimer {
  readonly id: number;
  readonly at: number;
  readonly callback: () => void;
}

/**
 * Zegar sesji łączący tryb rzeczywisty z trybem wirtualnym.
 *
 * W trybie rzeczywistym czas pochodzi z zegara systemowego przekazanego w konstruktorze i może
 * zostać wstrzymany oraz wznowiony. W trybie wirtualnym czas jest w pełni kontrolowany przez
 * wywołania metod `advance` oraz `setVirtualNow`, a zaplanowane zegary jednorazowe uruchamiają się
 * wyłącznie w trakcie przesuwania czasu wirtualnego.
 */
class VirtualClock implements Clock {
  #mode: ClockMode;
  #logical = 0;
  #virtualNow: number;
  #paused = false;
  #pausedAt = 0;
  #offset = 0;
  #timers: ScheduledTimer[] = [];
  #nextTimerId = 1;
  readonly #wall: Clock;

  /**
   * Tworzy zegar w zadanym trybie.
   *
   * @param mode Tryb pracy zegara: rzeczywisty albo wirtualny.
   * @param wall Zegar systemowy wykorzystywany w trybie rzeczywistym.
   * @param startAt Początkowy wirtualny znacznik czasu wykorzystywany w trybie wirtualnym.
   */
  constructor(mode: ClockMode, wall: Clock, startAt = 0) {
    this.#mode = mode;
    this.#wall = wall;
    this.#virtualNow = startAt;
  }

  /** Zwraca bieżący tryb pracy zegara. */
  get mode(): ClockMode {
    return this.#mode;
  }

  /** Zwraca bieżący znacznik czasu logicznego, zwiększany przez metodę `tick`. */
  get logicalTs(): number {
    return this.#logical;
  }

  /** Informuje, czy zegar jest wstrzymany. */
  get paused(): boolean {
    return this.#paused;
  }

  /**
   * Zwiększa i zwraca znacznik czasu logicznego.
   *
   * @returns Nowa wartość znacznika czasu logicznego po zwiększeniu o jeden.
   */
  tick(): number {
    return ++this.#logical;
  }

  /**
   * Zwraca bieżący znacznik czasu rzeczywistego.
   *
   * @returns W trybie wirtualnym bieżący czas wirtualny; w trybie rzeczywistym czas wstrzymania,
   *   gdy zegar jest wstrzymany, albo czas zegara systemowego skorygowany o przesunięcie.
   */
  now(): number {
    if (this.#mode === "virtual") return this.#virtualNow;
    if (this.#paused) return this.#pausedAt;
    return this.#wall.now() - this.#offset;
  }

  /**
   * Zwraca monotoniczny znacznik czasu niezależny od korekt zegara systemowego.
   *
   * @returns W trybie wirtualnym bieżący czas wirtualny; w trybie rzeczywistym monotoniczny czas
   *   zegara systemowego.
   */
  monotonicNow(): number {
    if (this.#mode === "virtual") return this.#virtualNow;
    return this.#wall.monotonicNow();
  }

  /**
   * Planuje jednorazowe wywołanie funkcji po upływie zadanego czasu.
   *
   * W trybie rzeczywistym zadanie jest delegowane do zegara systemowego. W trybie wirtualnym
   * zadanie zostaje zapamiętane i uruchomione dopiero przez metodę `advance`.
   *
   * @param callback Funkcja wywoływana po upływie zadanego czasu.
   * @param ms Czas oczekiwania w milisekundach.
   * @param options Opcje przekazywane zegarowi systemowemu w trybie rzeczywistym.
   * @returns Funkcja anulująca zaplanowane zadanie.
   */
  setTimeout(callback: () => void, ms: number, options?: { unref?: boolean }): () => void {
    if (this.#mode === "wall") return this.#wall.setTimeout(callback, ms, options);
    const timer: ScheduledTimer = { id: this.#nextTimerId++, at: this.#virtualNow + ms, callback };
    this.#timers.push(timer);
    this.#timers.sort((a, b) => a.at - b.at || a.id - b.id);
    return () => {
      this.#timers = this.#timers.filter((candidate) => candidate.id !== timer.id);
    };
  }

  /**
   * Przesuwa czas wirtualny o zadaną liczbę milisekund, uruchamiając po drodze zapadające zegary.
   *
   * @param ms Liczba milisekund, o którą przesuwany jest czas wirtualny.
   * @returns Liczba zegarów jednorazowych uruchomionych podczas przesuwania.
   * @throws Error, gdy zegar nie pracuje w trybie wirtualnym.
   */
  advance(ms: number): number {
    if (this.#mode !== "virtual") throw new Error("advance() requires virtual mode");
    const target = this.#virtualNow + ms;
    let fired = 0;
    while (this.#timers.length > 0 && (this.#timers[0] as ScheduledTimer).at <= target) {
      const timer = this.#timers.shift() as ScheduledTimer;
      this.#virtualNow = timer.at;
      timer.callback();
      fired++;
    }
    this.#virtualNow = target;
    return fired;
  }

  /**
   * Ustawia bieżący czas wirtualny bez uruchamiania zaplanowanych zegarów.
   *
   * @param wallTs Nowy wirtualny znacznik czasu.
   * @throws Error, gdy zegar nie pracuje w trybie wirtualnym.
   */
  setVirtualNow(wallTs: number): void {
    if (this.#mode !== "virtual") throw new Error("setVirtualNow() requires virtual mode");
    this.#virtualNow = wallTs;
  }

  /**
   * Wstrzymuje upływ czasu rzeczywistego, zapamiętując chwilę wstrzymania. Wywołanie na zegarze
   * już wstrzymanym nie zmienia stanu.
   */
  pause(): void {
    if (this.#paused) return;
    this.#pausedAt = this.now();
    this.#paused = true;
  }

  /**
   * Wznawia upływ czasu rzeczywistego. W trybie rzeczywistym koryguje przesunięcie tak, aby czas
   * raportowany przez metodę `now` był ciągły względem chwili wstrzymania. Wywołanie na zegarze,
   * który nie jest wstrzymany, nie zmienia stanu.
   */
  resume(): void {
    if (!this.#paused) return;
    if (this.#mode === "wall") this.#offset = this.#wall.now() - this.#pausedAt;
    this.#paused = false;
  }

  /**
   * Zwraca liczbę zegarów jednorazowych oczekujących na uruchomienie w trybie wirtualnym.
   *
   * @returns Liczba oczekujących zegarów jednorazowych.
   */
  pendingTimers(): number {
    return this.#timers.length;
  }
}

export { VirtualClock };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
