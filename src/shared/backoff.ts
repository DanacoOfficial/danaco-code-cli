// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł opóźnień ponowień. Odpowiada za wyliczenie czasu oczekiwania przed kolejną próbą
// żądania: wzrost wykładniczy, sufit i losowy rozrzut.

// --- Warianty rozrzutu i parametry jednego wyliczenia ---
/**
 * Sposób losowego rozrzutu opóźnienia: `none` — brak; `proportional` — dodaje do opóźnienia ułamek
 * do `ratio`; `symmetric` — odchyla w obie strony o `ratio`; `full` — losuje między `floorMs` a
 * opóźnieniem.
 */
type Jitter =
  | { kind: "none" }
  | { kind: "proportional"; ratio: number }
  | { kind: "symmetric"; ratio: number }
  | { kind: "full"; floorMs: number };

/**
 * Dane jednego wyliczenia: numer próby liczony od 1, opóźnienie bazowe, sufit, mnożnik wzrostu,
 * rozrzut i źródło losowości.
 */
interface BackoffInput {
  attempt: number;
  baseMs: number;
  capMs?: number;
  factor?: number;
  jitter?: Jitter;
  random?: () => number;
}

// --- Wyliczenie opóźnienia dla podanego numeru próby ---
/**
 * Zwraca opóźnienie w milisekundach: `baseMs · factor^(attempt−1)`, ograniczone do `capMs`, po
 * czym nakłada wybrany rozrzut.
 */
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
