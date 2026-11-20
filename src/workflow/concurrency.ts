// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Pula slotów workflow: ogranicza liczbę agentów pracujących naraz, rozsuwa ich starty i pozwala
// zaczekać na dokończenie wszystkich slotów (odpowiednik inSlot/join i PREFIX_STAGGER pierwowzoru).

import { sleep } from "../shared/index.ts";
import type { Clock } from "../shared/index.ts";
import type { ConcurrencyConfig, ConcurrencyGate } from "../agents/shared-types.ts";

interface SlotPoolDeps {
  clock?: Clock;
}

/** Pula slotów; wartość maxConcurrent równa zeru oznacza brak limitu współbieżności. */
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

  // Obejmuje też zadania dodane w trakcie oczekiwania.
  async join(): Promise<void> {
    while (this.inflight.size > 0) await Promise.allSettled([...this.inflight]);
  }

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
