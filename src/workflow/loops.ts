// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wykonanie pętli agentowej: ciało pętli uruchamiamy wielokrotnie do spełnienia warunku stopu lub
// limitu iteracji. Pipeline może zawierać dziesiątki takich pętli.

import { emptyLoopState, shouldStop } from "./stop-conditions.ts";
import type { LoopState } from "./stop-conditions.ts";
import type { LoopNode } from "./types.ts";

/**
 * Zaczepy pętli: uruchomienie ciała pętli dla danej iteracji zwracające cząstkową zmianę stanu.
 */
interface LoopHooks {
  runBody(iteration: number): Promise<Partial<LoopState>>;
}

/**
 * Uruchamia pętlę: przed każdą iteracją sprawdza limit i warunek stopu, po iteracji scala
 * cząstkową zmianę stanu, a zużyte tokeny sumuje. Zwraca końcowy stan pętli.
 */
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
