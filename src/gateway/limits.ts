// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Limity żądań nakładane przed wysłaniem do dostawcy, przeniesione z bramy. Chronią proces przed
// przeciążeniem przez własnych agentów i nie zastępują limitów dostawcy.

/** Wynik dopuszczenia; `retryAfterSeconds` jest wartością dla nagłówka Retry-After przy odmowie. */
interface Admission {
  admitted: boolean;
  reason: string;
  retryAfterSeconds: number;
}

interface LimitSettings {
  perMinute: number;
  concurrent: number;
  queueMax?: number;
  queueTimeoutSeconds?: number;
  gatewayConcurrent?: number;
  clock?: () => number;
}

interface Waiter {
  key: string;
  resolve: (admitted: boolean) => void;
  done: boolean;
}

/**
 * Okno żądań na minutę jest przesuwne i liczone dla klucza osobno, a limit równoległości ma dwa
 * poziomy: klucza i całego procesu. Żądanie, które nie mieści się w limicie równoległości, czeka w
 * kolejce w kolejności przyjścia; odmowa z okna minutowego nie trafia do kolejki, bo czekanie
 * przekraczałoby czas oczekiwania klienta. Zegar jest monotoniczny i liczony w sekundach.
 */
class ClientLimits {
  readonly #perMinute: number;
  readonly #concurrent: number;
  readonly #queueMax: number;
  readonly #queueTimeoutSeconds: number;
  readonly #gatewayConcurrent: number;
  readonly #clock: () => number;
  readonly #windows = new Map<string, number[]>();
  readonly #inflight = new Map<string, number>();
  readonly #overrides = new Map<string, [perMinute: number, concurrent: number]>();
  #waiters: Waiter[] = [];
  #total = 0;

  constructor(settings: LimitSettings) {
    this.#perMinute = settings.perMinute;
    this.#concurrent = settings.concurrent;
    this.#queueMax = settings.queueMax ?? 0;
    this.#queueTimeoutSeconds = settings.queueTimeoutSeconds ?? 0;
    this.#gatewayConcurrent = settings.gatewayConcurrent ?? 2 ** 30;
    this.#clock = settings.clock ?? (() => performance.now() / 1000);
  }

  #limitsFor(key: string): [number, number] {
    return this.#overrides.get(key) ?? [this.#perMinute, this.#concurrent];
  }

  #admissible(key: string): boolean {
    return (this.#inflight.get(key) ?? 0) < this.#limitsFor(key)[1] && this.#total < this.#gatewayConcurrent;
  }

  #admit(key: string): void {
    this.#inflight.set(key, (this.#inflight.get(key) ?? 0) + 1);
    this.#total += 1;
  }

  /** `limits` zastępuje limity domyślne klucza do chwili, gdy klucz nie ma już żadnych żądań. */
  async enter(key: string, limits?: [perMinute: number, concurrent: number]): Promise<Admission> {
    if (limits) this.#overrides.set(key, limits);
    const perMinute = this.#limitsFor(key)[0];
    const now = this.#clock();
    const window = this.#windows.get(key) ?? [];
    this.#windows.set(key, window);
    while (window.length > 0 && now - (window[0] ?? 0) >= 60) window.shift();
    if (window.length >= perMinute) {
      const retry = Math.max(1, Math.trunc(60 - (now - (window[0] ?? now))) + 1);
      return {
        admitted: false,
        reason: `The limit allows at most ${perMinute} requests per minute. Retry after the time given in the Retry-After header.`,
        retryAfterSeconds: retry,
      };
    }
    window.push(now);
    if (this.#admissible(key) && !this.#waiters.some((waiter) => waiter.key === key)) {
      this.#admit(key);
      return { admitted: true, reason: "", retryAfterSeconds: 0 };
    }
    if (this.#waiters.length >= this.#queueMax || this.#queueTimeoutSeconds <= 0)
      return {
        admitted: false,
        reason: "The concurrent request limit is reached and the waiting queue is full. Retry after the time given in the Retry-After header.",
        retryAfterSeconds: 1,
      };
    return this.#wait(key);
  }

  #wait(key: string): Promise<Admission> {
    return new Promise<Admission>((resolve) => {
      const waiter: Waiter = { key, done: false, resolve: () => undefined };
      const timer = setTimeout(() => {
        if (waiter.done) return;
        waiter.done = true;
        this.#waiters = this.#waiters.filter((entry) => entry !== waiter);
        resolve({
          admitted: false,
          reason: `The request waited in the queue longer than ${Math.trunc(this.#queueTimeoutSeconds)} s. Retry after the time given in the Retry-After header.`,
          retryAfterSeconds: 1,
        });
      }, this.#queueTimeoutSeconds * 1000);
      waiter.resolve = () => {
        clearTimeout(timer);
        resolve({ admitted: true, reason: "", retryAfterSeconds: 0 });
      };
      this.#waiters.push(waiter);
    });
  }

  /** Klucz bez trwających żądań i bez wpisów w oknie traci zastąpione limity. */
  leave(key: string): void {
    const count = (this.#inflight.get(key) ?? 0) - 1;
    if (count > 0) this.#inflight.set(key, count);
    else {
      this.#inflight.delete(key);
      const window = this.#windows.get(key);
      if (window !== undefined && window.length === 0) {
        this.#windows.delete(key);
        this.#overrides.delete(key);
      }
    }
    this.#total = Math.max(0, this.#total - 1);
    this.#wake();
  }

  #wake(): void {
    for (const waiter of [...this.#waiters]) {
      if (waiter.done) continue;
      if (this.#admissible(waiter.key)) {
        this.#admit(waiter.key);
        waiter.done = true;
        this.#waiters = this.#waiters.filter((entry) => entry !== waiter);
        waiter.resolve(true);
      }
      if (this.#total >= this.#gatewayConcurrent) break;
    }
  }

  state(): { inflight: number; queued: number } {
    return { inflight: this.#total, queued: this.#waiters.length };
  }
}

export { ClientLimits };
export type { Admission, LimitSettings };
