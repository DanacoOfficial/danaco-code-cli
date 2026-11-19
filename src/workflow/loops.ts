// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wykonanie pętli agentowej.

import { emptyLoopState, shouldStop } from "./stop-conditions.ts";
import type { LoopState } from "./stop-conditions.ts";
import type { LoopNode } from "./types.ts";

interface LoopHooks {
  runBody(iteration: number): Promise<Partial<LoopState>>;
}

/** Uruchamia pętlę do limitu albo warunku stopu. */
async function runLoop(node: LoopNode, hooks: LoopHooks): Promise<LoopState> {
  const state = emptyLoopState();
  const atLimit = (): boolean => node.maxIterations > 0 && state.iteration >= node.maxIterations;
  while (!atLimit() && !shouldStop(node.stop, state)) {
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
