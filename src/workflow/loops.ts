// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wykonania pętli agentowej. Odpowiada za wielokrotne uruchomienie ciała pętli aż do
// spełnienia warunku stopu lub limitu iteracji; pipeline może zawierać dziesiątki takich pętli.

import { emptyLoopState, shouldStop } from "./stop-conditions.ts";
import type { LoopState } from "./stop-conditions.ts";
import type { LoopNode } from "./types.ts";

// --- Pętla sterowana warunkiem stopu i limitem iteracji ---
interface LoopHooks {
  runBody(iteration: number): Promise<Partial<LoopState>>;
}

async function runLoop(node: LoopNode, hooks: LoopHooks): Promise<LoopState> {
  const state = emptyLoopState();
  while (!(node.maxIterations > 0 && state.iteration >= node.maxIterations) && !shouldStop(node.stop, state)) {
    const delta = await hooks.runBody(state.iteration);
    state.iteration += 1;
    if (delta.stalledRounds !== undefined) state.stalledRounds = delta.stalledRounds;
    if (delta.freshResults !== undefined) state.freshResults = delta.freshResults;
    if (delta.goalReached !== undefined) state.goalReached = delta.goalReached;
    if (delta.spentTokens !== undefined) state.spentTokens += delta.spentTokens;
  }
  return state;
}

export { runLoop };
export type { LoopHooks };
