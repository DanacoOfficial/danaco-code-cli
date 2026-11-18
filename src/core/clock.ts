// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł zegara wirtualnego. Odpowiada za czas rdzenia zgodny z interfejsem Clock: licznik czasu
// logicznego, tryb ścienny z pauzą oraz tryb wirtualny z timerami odpalanymi przez advance.
import type { Clock } from "../shared/index.ts";
import type { ClockMode } from "./keys.ts";

// --- Timer zaplanowany w trybie wirtualnym ---
interface ScheduledTimer {
  readonly id: number;
  readonly at: number;
  readonly callback: () => void;
}

// --- Zegar wirtualny ---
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

  constructor(mode: ClockMode, wall: Clock, startAt = 0) {
    this.#mode = mode;
    this.#wall = wall;
    this.#virtualNow = startAt;
  }

  get mode(): ClockMode {
    return this.#mode;
  }

  get logicalTs(): number {
    return this.#logical;
  }

  get paused(): boolean {
    return this.#paused;
  }

  tick(): number {
    return ++this.#logical;
  }

  now(): number {
    if (this.#mode === "virtual") return this.#virtualNow;
    if (this.#paused) return this.#pausedAt;
    return this.#wall.now() - this.#offset;
  }

  monotonicNow(): number {
    if (this.#mode === "virtual") return this.#virtualNow;
    return this.#wall.monotonicNow();
  }

  setTimeout(callback: () => void, ms: number, options?: { unref?: boolean }): () => void {
    if (this.#mode === "wall") return this.#wall.setTimeout(callback, ms, options);
    const timer: ScheduledTimer = { id: this.#nextTimerId++, at: this.#virtualNow + ms, callback };
    this.#timers.push(timer);
    this.#timers.sort((a, b) => a.at - b.at || a.id - b.id);
    return () => {
      this.#timers = this.#timers.filter((candidate) => candidate.id !== timer.id);
    };
  }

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

  setVirtualNow(wallTs: number): void {
    if (this.#mode !== "virtual") throw new Error("setVirtualNow() requires virtual mode");
    this.#virtualNow = wallTs;
  }

  pause(): void {
    if (this.#paused) return;
    this.#pausedAt = this.now();
    this.#paused = true;
  }

  resume(): void {
    if (!this.#paused) return;
    if (this.#mode === "wall") this.#offset = this.#wall.now() - this.#pausedAt;
    this.#paused = false;
  }

  pendingTimers(): number {
    return this.#timers.length;
  }
}

export { VirtualClock };
