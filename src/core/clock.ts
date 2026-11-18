// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł zegara wirtualnego. Odpowiada za czas rdzenia zgodny z interfejsem Clock: licznik czasu
// logicznego, tryb ścienny z pauzą oraz tryb wirtualny z timerami odpalanymi przez advance.
import type { Clock } from "../shared/index.ts";
import type { ClockMode } from "./keys.ts";

// --- Timer zaplanowany w trybie wirtualnym ---
/**
 * Timer trybu wirtualnego: identyfikator, czas wirtualny odpalenia i wywołanie zwrotne.
 */
interface ScheduledTimer {
  readonly id: number;
  readonly at: number;
  readonly callback: () => void;
}

// --- Zegar wirtualny ---
/**
 * Zegar rdzenia zgodny z `Clock`. W trybie `wall` czyta czas systemowy (pauza zamraża odczyt,
 * wznowienie przesuwa offset), w trybie `virtual` czas płynie tylko przez `advance`, a timery
 * odpalają w kolejności czasu i numeru. Licznik `tick` daje czas logiczny niezależny od trybu.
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
   * Tworzy zegar w podanym trybie na bazie zegara ściennego; `startAt` ustala czas wirtualny.
   */
  constructor(mode: ClockMode, wall: Clock, startAt = 0) {
    this.#mode = mode;
    this.#wall = wall;
    this.#virtualNow = startAt;
  }

  /**
   * Tryb pracy zegara: `wall` albo `virtual`.
   */
  get mode(): ClockMode {
    return this.#mode;
  }

  /**
   * Bieżąca wartość licznika logicznego (liczba wykonanych `tick`).
   */
  get logicalTs(): number {
    return this.#logical;
  }

  /**
   * Czy zegar jest zatrzymany przez `pause`.
   */
  get paused(): boolean {
    return this.#paused;
  }

  /**
   * Zwiększa licznik logiczny o jeden i zwraca nową wartość.
   */
  tick(): number {
    return ++this.#logical;
  }

  /**
   * Czas ścienny: w trybie wirtualnym czas wirtualny, w pauzie wartość z chwili zatrzymania,
   * inaczej czas systemu pomniejszony o offset pauz.
   */
  now(): number {
    if (this.#mode === "virtual") return this.#virtualNow;
    if (this.#paused) return this.#pausedAt;
    return this.#wall.now() - this.#offset;
  }

  /**
   * Czas monotoniczny do mierzenia odstępów; w trybie wirtualnym równy czasowi wirtualnemu.
   */
  monotonicNow(): number {
    if (this.#mode === "virtual") return this.#virtualNow;
    return this.#wall.monotonicNow();
  }

  /**
   * Planuje wywołanie po `ms`. W trybie `wall` deleguje do zegara ściennego; w `virtual` dodaje
   * timer odpalany przez `advance`. Zwraca funkcję anulującą.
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
   * Przesuwa czas wirtualny o `ms`, odpalając po kolei timery, których czas minął; zwraca ich
   * liczbę. W trybie `wall` rzuca błąd.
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
   * Ustawia czas wirtualny bez odpalania timerów (odtwarzanie dziennika). Tylko tryb `virtual`.
   */
  setVirtualNow(wallTs: number): void {
    if (this.#mode !== "virtual") throw new Error("setVirtualNow() requires virtual mode");
    this.#virtualNow = wallTs;
  }

  /**
   * Zamraża odczyt czasu ściennego; ponowne wywołanie nic nie zmienia.
   */
  pause(): void {
    if (this.#paused) return;
    this.#pausedAt = this.now();
    this.#paused = true;
  }

  /**
   * Wznawia zegar po pauzie, powiększając offset o czas trwania pauzy, by `now` nie skoczyło.
   */
  resume(): void {
    if (!this.#paused) return;
    if (this.#mode === "wall") this.#offset = this.#wall.now() - this.#pausedAt;
    this.#paused = false;
  }

  /**
   * Liczba timerów oczekujących w trybie wirtualnym.
   */
  pendingTimers(): number {
    return this.#timers.length;
  }
}

export { VirtualClock };
