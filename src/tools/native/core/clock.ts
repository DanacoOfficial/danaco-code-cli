// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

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
    if (options?.unref === true) timer.unref();
    return () => clearTimeout(timer);
  },
};

function defer(action: () => void): void {
  setImmediate(action);
}

function isoStamp(now: number): string {
  return new Date(now).toISOString().replace(/\.\d{3}Z$/, "Z");
}

function formatDuration(ms: number): string {
  if (ms < 1000) return Math.round(ms) + " ms";
  if (ms < 59_950) return (ms / 1000).toFixed(1) + " s";
  const seconds = Math.round(ms / 1000);
  return Math.floor(seconds / 60) + " min " + (seconds % 60) + " s";
}

export { systemClock, defer, isoStamp, formatDuration };
export type { Clock };
