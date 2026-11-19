// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Jedyne dozwolone źródło czasu w Code CLI; umożliwia zegar wirtualny.

interface Clock {
  now(): number;
  monotonicNow(): number;
  setTimeout(callback: () => void, ms: number, options?: { unref?: boolean }): () => void;
}

const systemClock: Clock = {
  now: () => Date.now(),
  monotonicNow: () => performance.now(),
  setTimeout(callback, ms, options) {
    const timer = setTimeout(callback, ms);
    if (options?.unref) timer.unref();
    return () => clearTimeout(timer);
  },
};

/** Czeka podany czas; anulowanie odrzuca obietnicę błędem `aborted`. */
function sleep(ms: number, clock: Clock = systemClock, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("aborted"));
      return;
    }
    const cancel = clock.setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    function onAbort(): void {
      cancel();
      reject(new Error("aborted"));
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export { systemClock, sleep };
export type { Clock };
