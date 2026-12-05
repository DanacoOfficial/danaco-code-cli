// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/workflow/concurrency.ts
// Responsibility:   moduł ogranicza liczbę agentów pracujących jednocześnie do zadanego limitu, rozsuwa w czasie momenty ich startu o stały odstęp, pozwala zaczekać na dokończenie wszystkich slotów łącznie z zadaniami dodanymi w trakcie oczekiwania oraz raportuje szczytową współbieżność.
// Dependencies:     moduł korzysta z funkcji sleep i typu Clock modułu shared oraz z typów ConcurrencyConfig i ConcurrencyGate modułu agents/shared-types.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { sleep } from "@danaco-code-cli/shared/index.ts";
import type { Clock } from "@danaco-code-cli/shared/index.ts";
import type { ConcurrencyConfig, ConcurrencyGate } from "../agents/shared-types.ts";

/** Zależności puli slotów: opcjonalny zegar sterujący odmierzaniem odstępów startu. */
interface SlotPoolDeps {
  clock?: Clock;
}

/**
 * Pula slotów współbieżności ograniczająca liczbę jednocześnie pracujących agentów oraz rozsuwająca
 * ich starty o stały odstęp. Wartość maxConcurrent równa zeru oznacza brak limitu współbieżności.
 */
class SlotPool implements ConcurrencyGate {
  private readonly limit: number;
  private readonly staggerMs: number;
  private readonly clock: Clock | undefined;
  private active = 0;
  private peak = 0;
  private nextStartAt = 0;
  private readonly waiters: Array<() => void> = [];
  private readonly inflight = new Set<Promise<void>>();

  constructor(config: ConcurrencyConfig, deps: SlotPoolDeps = {}) {
    this.limit = config.maxConcurrent > 0 ? Math.floor(config.maxConcurrent) : 0;
    this.staggerMs = config.staggerMs > 0 ? config.staggerMs : 0;
    this.clock = deps.clock;
  }

  /**
   * Wykonuje zadanie w obrębie slotu puli, zajmując slot na czas jego trwania i zwalniając go po zakończeniu.
   *
   * @param run Zadanie wykonywane po zajęciu slotu.
   * @returns Wartość zwrócona przez zadanie.
   * @remarks Zadanie jest śledzone aż do zakończenia, przez co obejmuje je oczekiwanie metody join.
   */
  async inSlot<T>(run: () => Promise<T>): Promise<T> {
    let settle: () => void = () => undefined;
    const tracker = new Promise<void>((resolve) => {
      settle = resolve;
    });
    this.inflight.add(tracker);
    try {
      return await this.execute(run);
    } finally {
      this.inflight.delete(tracker);
      settle();
    }
  }

  /**
   * Czeka na dokończenie wszystkich śledzonych zadań, obejmując również zadania dodane w trakcie oczekiwania.
   *
   * @returns Obietnica rozwiązywana, gdy żadne śledzone zadanie nie pozostaje w toku.
   */
  async join(): Promise<void> {
    while (this.inflight.size > 0) await Promise.allSettled([...this.inflight]);
  }

  /**
   * Zwraca szczytową liczbę jednocześnie zajętych slotów odnotowaną od utworzenia puli.
   *
   * @returns Szczytowa współbieżność puli.
   */
  peakConcurrency(): number {
    return this.peak;
  }

  private async execute<T>(run: () => Promise<T>): Promise<T> {
    await this.acquire();
    try {
      await this.stagger();
      return await run();
    } finally {
      this.release();
    }
  }

  private acquire(): Promise<void> {
    if (this.limit === 0 || this.active < this.limit) {
      this.enter();
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.waiters.push(() => {
        this.enter();
        resolve();
      });
    });
  }

  private enter(): void {
    this.active += 1;
    if (this.active > this.peak) this.peak = this.active;
  }

  private release(): void {
    this.active -= 1;
    const next = this.waiters.shift();
    if (next !== undefined) next();
  }

  private async stagger(): Promise<void> {
    if (this.staggerMs === 0) return;
    const now = this.clock !== undefined ? this.clock.now() : Date.now();
    const startAt = Math.max(now, this.nextStartAt);
    this.nextStartAt = startAt + this.staggerMs;
    const wait = startAt - now;
    if (wait > 0) await sleep(wait, this.clock);
  }
}

export { SlotPool };
export type { SlotPoolDeps };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
