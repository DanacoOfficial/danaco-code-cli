// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł warunków stopu pętli. Odpowiada za stan pojedynczej pętli i za rozstrzygnięcie,
// czy pętla ma się zatrzymać: po turach, po budżecie, przy zastoju, po osiągnięciu celu lub po wyczerpaniu.

// --- Stan pętli i decyzja o zatrzymaniu ---
import type { StopCondition } from "./types.ts";

interface LoopState {
  iteration: number;
  stalledRounds: number;
  freshResults: number;
  goalReached: boolean;
  spentTokens: number;
}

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

function emptyLoopState(): LoopState {
  return { iteration: 0, stalledRounds: 0, freshResults: 0, goalReached: false, spentTokens: 0 };
}

export { shouldStop, emptyLoopState };
export type { LoopState };
