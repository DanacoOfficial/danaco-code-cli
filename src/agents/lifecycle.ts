// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Maszyna stanów agenta. Dozwolone są tylko przejścia z tabeli, a próba przejścia niedozwolonego
// kończy się czytelnym błędem, dzięki czemu stan agenta nie zostaje zmieniony przez pomyłkę.

import { DanacoError, ok, err } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import type { AgentState, AgentStatus } from "./types.ts";

/** Dla każdego stanu lista stanów docelowych; stany końcowe mają listę pustą. */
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

function canTransition(from: AgentState, to: AgentState): boolean {
  return TRANSITIONS[from].includes(to);
}

function transition(status: AgentStatus, to: AgentState): Result<AgentStatus, DanacoError> {
  if (canTransition(status.state, to)) return ok({ ...status, state: to });
  const message = "Agent cannot move from state " + status.state + " to " + to + ".";
  return err(new DanacoError("agent_invalid_transition", message));
}

export { canTransition, transition, TRANSITIONS };
