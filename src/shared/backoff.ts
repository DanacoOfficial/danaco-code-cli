// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł opóźnień ponowień. Odpowiada za wyliczenie czasu oczekiwania przed kolejną próbą
// żądania: wzrost wykładniczy, sufit i losowy rozrzut.

// --- Warianty rozrzutu i parametry jednego wyliczenia ---
type Jitter =
  | { kind: "none" }
  | { kind: "proportional"; ratio: number }
  | { kind: "symmetric"; ratio: number }
  | { kind: "full"; floorMs: number };

interface BackoffInput {
  attempt: number;
  baseMs: number;
  capMs?: number;
  factor?: number;
  jitter?: Jitter;
  random?: () => number;
}

// --- Wyliczenie opóźnienia dla podanego numeru próby ---
function backoff(input: BackoffInput): number {
  const cap = input.capMs ?? Number.POSITIVE_INFINITY;
  const factor = input.factor ?? 2;
  const jitter = input.jitter ?? { kind: "none" };
  const random = input.random ?? Math.random;
  const delay = Math.min(cap, input.baseMs * factor ** (input.attempt - 1));
  switch (jitter.kind) {
    case "none":
      return delay;
    case "proportional":
      return delay + random() * jitter.ratio * delay;
    case "symmetric":
      return Math.max(0, delay + delay * jitter.ratio * (2 * random() - 1));
    case "full": {
      const floor = Math.min(jitter.floorMs, delay);
      return floor + random() * (delay - floor);
    }
  }
}

export { backoff };
export type { BackoffInput, Jitter };
