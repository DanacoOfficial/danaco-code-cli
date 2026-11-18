// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł warunków stopu pętli. Odpowiada za stan pojedynczej pętli i za rozstrzygnięcie, czy pętla
// ma się zatrzymać: po turach, po budżecie, przy zastoju, po osiągnięciu celu lub po wyczerpaniu.

import type { StopCondition } from "./types.ts";

// --- Stan pętli i decyzja o zatrzymaniu ---
/** Stan pętli: numer iteracji, rundy zastoju, świeże wyniki, osiągnięcie celu i zużyte tokeny. */
interface LoopState {
  iteration: number;
  stalledRounds: number;
  freshResults: number;
  goalReached: boolean;
  spentTokens: number;
}

/** Rozstrzyga, czy warunek stopu jest spełniony dla danego stanu pętli. */
function shouldStop(condition: StopCondition, state: LoopState): boolean {
  switch (condition.kind) {
    case "turns":
      return state.iteration >= Number(condition.value);
    case "budget":
      return state.spentTokens >= Number(condition.value);
    case "stall":
      return state.stalledRounds >= Number(condition.value);
    case "goal":
      return state.goalReached;
    case "dry":
      return state.iteration > 0 && state.freshResults === 0;
  }
}

/** Zwraca wyzerowany stan pętli przed pierwszą iteracją. */
function emptyLoopState(): LoopState {
  return { iteration: 0, stalledRounds: 0, freshResults: 0, goalReached: false, spentTokens: 0 };
}

export { shouldStop, emptyLoopState };
export type { LoopState };
