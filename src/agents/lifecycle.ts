// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł cyklu życia agenta. Odpowiada za dozwolone przejścia między stanami agenta i za
// bezpieczną zmianę stanu z czytelnym błędem przy przejściu niedozwolonym.

import { DanacoError, ok, err } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import type { AgentState, AgentStatus } from "./types.ts";

// --- Mapa dozwolonych przejść stanów ---
/** Dla każdego stanu lista stanów, do których agent może przejść; stany końcowe są puste. */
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

// --- Kontrola i wykonanie przejścia ---
/** Zwraca, czy przejście ze stanu from do stanu to jest dozwolone. */
function canTransition(from: AgentState, to: AgentState): boolean {
  return TRANSITIONS[from].includes(to);
}

/** Zwraca nowy status po przejściu albo błąd, gdy przejście jest niedozwolone. */
function transition(status: AgentStatus, to: AgentState): Result<AgentStatus, DanacoError> {
  if (!canTransition(status.state, to)) {
    return err(
      new DanacoError("agent_invalid_transition", "Agent cannot move from state " + status.state + " to state " + to + "."),
    );
  }
  return ok({ ...status, state: to });
}

export { canTransition, transition, TRANSITIONS };
