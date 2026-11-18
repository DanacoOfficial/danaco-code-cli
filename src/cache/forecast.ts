// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Prognoza odstępu między wywołaniami (EWMA) i oczekiwanej liczby odczytów w oknie TTL.

interface Forecast {
  observe(nowMs: number): void;
  nextGapSeconds(): number;
  expectedReads(windowSeconds: number): number;
  samples(): number;
}

/** Bez dwóch obserwacji odstęp jest nieskończony, a oczekiwana liczba odczytów zero. */
class EwmaForecast implements Forecast {
  readonly #alpha: number;
  #last: number | undefined;
  #gapMs: number | undefined;
  #count = 0;

  constructor(alpha: number) {
    this.#alpha = alpha;
  }

  observe(nowMs: number): void {
    if (this.#last !== undefined) {
      const gap = Math.max(0, nowMs - this.#last);
      this.#gapMs = this.#gapMs === undefined ? gap : this.#gapMs + this.#alpha * (gap - this.#gapMs);
    }
    this.#last = nowMs;
    this.#count++;
  }

  nextGapSeconds(): number {
    return this.#gapMs === undefined ? Number.POSITIVE_INFINITY : this.#gapMs / 1000;
  }

  expectedReads(windowSeconds: number): number {
    const gap = this.nextGapSeconds();
    if (!Number.isFinite(gap) || gap <= 0) return 0;
    return Math.floor(windowSeconds / gap);
  }

  samples(): number {
    return this.#count;
  }
}

function createForecast(alpha: number): Forecast {
  return new EwmaForecast(alpha);
}

export { EwmaForecast, createForecast };
export type { Forecast };
