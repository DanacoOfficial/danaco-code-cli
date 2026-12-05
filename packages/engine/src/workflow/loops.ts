// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/workflow/loops.ts
// Responsibility:   moduł wykonuje ciało węzła pętli iteracyjnie aż do osiągnięcia limitu iteracji albo spełnienia warunku zatrzymania, akumulując po każdej iteracji zgłoszone przez ciało różnice stanu, takie jak liczba rund zastoju, liczba świeżych wyników, osiągnięcie celu i zużyte tokeny.
// Dependencies:     moduł korzysta z funkcji emptyLoopState i shouldStop oraz typu LoopState modułu stop-conditions, a także z typu LoopNode modułu types.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { emptyLoopState, shouldStop } from "./stop-conditions.ts";
import type { LoopState } from "./stop-conditions.ts";
import type { LoopNode } from "./types.ts";

/** Punkty zaczepienia pętli: wykonanie ciała dla bieżącej iteracji zwracające różnicę stanu. */
interface LoopHooks {
  runBody(iteration: number): Promise<Partial<LoopState>>;
}

/**
 * Wykonuje ciało pętli aż do osiągnięcia limitu iteracji albo spełnienia warunku zatrzymania,
 * aktualizując stan o różnice zgłoszone przez każdą iterację.
 *
 * @param node Węzeł pętli wnoszący limit iteracji oraz warunek zatrzymania.
 * @param hooks Punkty zaczepienia dostarczające wykonanie ciała dla kolejnych iteracji.
 * @returns Końcowy stan pętli po jej zatrzymaniu.
 * @remarks Różnice stanu są nakładane selektywnie; pole spentTokens jest sumowane, pozostałe pola są
 * nadpisywane ostatnią zgłoszoną wartością.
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
