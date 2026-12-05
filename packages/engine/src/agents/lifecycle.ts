// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/agents/lifecycle.ts
// Responsibility:   moduł realizuje maszynę stanów cyklu życia agenta, udostępniając tabelę dozwolonych przejść oraz operacje sprawdzenia i wykonania przejścia. Przejście spoza tabeli kończy się błędem i nie zmienia stanu wejściowego.
// Dependencies:     typ Result oraz klasa błędu i konstruktory wyniku z modułu shared; typy AgentState oraz AgentStatus z modułu agents/types.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { DanacoError, ok, err } from "@danaco-code-cli/shared/index.ts";
import type { Result } from "@danaco-code-cli/shared/index.ts";
import type { AgentState, AgentStatus } from "./types.ts";

/**
 * Tabela dozwolonych przejść między stanami agenta; każdy stan odwzorowuje się na listę
 * stanów docelowych osiągalnych bezpośrednio z tego stanu.
 */
const TRANSITIONS: Record<AgentState, readonly AgentState[]> = {
  created: ["queued", "running", "stopped", "failed"],
  queued: ["running", "stopped", "failed"],
  running: ["paused", "stopping", "done", "failed"],
  paused: ["running", "stopping", "stopped"],
  stopping: ["stopped", "failed"],
  stopped: [],
  failed: [],
  done: [],
};

/**
 * Sprawdza, czy bezpośrednie przejście między dwoma stanami jest dozwolone przez tabelę przejść.
 *
 * @param from Stan wyjściowy agenta.
 * @param to Rozważany stan docelowy agenta.
 * @returns Wartość prawdziwa, gdy przejście jest dozwolone; w przeciwnym razie wartość fałszywa.
 * @remarks Funkcja jest czysta i nie zgłasza błędów.
 */
function canTransition(from: AgentState, to: AgentState): boolean {
  return TRANSITIONS[from].includes(to);
}

/**
 * Wykonuje przejście statusu agenta do nowego stanu, jeśli przejście jest dozwolone.
 *
 * @param status Bieżący status agenta podlegający przejściu.
 * @param to Docelowy stan agenta.
 * @returns Wynik pomyślny z nowym statusem o zmienionym stanie, gdy przejście jest dozwolone;
 *   w przeciwnym razie wynik błędny z błędem o kodzie agent_invalid_transition.
 * @remarks Funkcja nie modyfikuje przekazanego statusu; przy powodzeniu zwraca nową kopię.
 */
function transition(status: AgentStatus, to: AgentState): Result<AgentStatus, DanacoError> {
  if (canTransition(status.state, to)) return ok({ ...status, state: to });
  const message = "Agent cannot move from state " + status.state + " to " + to + ".";
  return err(new DanacoError("agent_invalid_transition", message));
}

export { canTransition, transition, TRANSITIONS };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
