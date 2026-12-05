// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/workflow/stop-conditions.ts
// Responsibility:   moduł definiuje strukturę stanu iteracji pętli oraz funkcję oceniającą, czy zadany warunek zatrzymania jest spełniony dla bieżącego stanu, a także funkcję tworzącą stan początkowy pętli.
// Dependencies:     moduł korzysta z typu StopCondition modułu types opisującego warunek zatrzymania.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { StopCondition } from "./types.ts";

/** Stan iteracji pętli: numer iteracji, liczba rund zastoju, liczba świeżych wyników, znacznik osiągnięcia celu oraz zużyte tokeny. */
interface LoopState {
  iteration: number;
  stalledRounds: number;
  freshResults: number;
  goalReached: boolean;
  spentTokens: number;
}

/**
 * Rozstrzyga, czy warunek zatrzymania pętli jest spełniony dla bieżącego stanu iteracji.
 *
 * @param condition Warunek zatrzymania wraz z progiem liczbowym albo etykietą celu.
 * @param state Bieżący stan iteracji pętli porównywany z progiem warunku.
 * @returns Wartość prawda, gdy pętla powinna zostać zatrzymana, w przeciwnym razie fałsz.
 */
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

/**
 * Tworzy początkowy stan pętli z wyzerowanymi licznikami i niezrealizowanym celem.
 *
 * @returns Nowy stan pętli przed pierwszą iteracją.
 */
function emptyLoopState(): LoopState {
  return { iteration: 0, stalledRounds: 0, freshResults: 0, goalReached: false, spentTokens: 0 };
}

export { shouldStop, emptyLoopState };
export type { LoopState };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
