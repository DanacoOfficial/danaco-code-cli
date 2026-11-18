// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł torów uruchomienia agenta. Odpowiada za ewidencję torów, w których żyje agent: osobna
// sesja, sesja zagnieżdżona, fork bieżącej sesji albo sąsiedni tor w tej samej sesji.

import { newId } from "../shared/index.ts";
import type { AgentId, LaunchMode } from "./types.ts";

// --- Tor uruchomienia i jego ewidencja ---
/** Tor uruchomienia agenta: identyfikator, tryb, agent oraz opcjonalna sesja-rodzic. */
interface Lane {
  id: string;
  mode: LaunchMode;
  agentId: AgentId;
  parentSessionId: string | undefined;
}

/** Ewidencja otwartych torów uruchomienia agentów w sesji. */
class LaneManager {
  private readonly lanes: Map<string, Lane>;
  /** Tworzy pustą ewidencję torów. */
  constructor() {
    this.lanes = new Map();
  }
  /** Otwiera tor dla agenta w danym trybie i zwraca jego rekord. */
  open(mode: LaunchMode, agentId: AgentId, parentSessionId?: string): Lane {
    const lane: Lane = { id: newId("lane-"), mode, agentId, parentSessionId };
    this.lanes.set(lane.id, lane);
    return lane;
  }
  /** Zamyka tor o danym identyfikatorze; zwraca, czy istniał. */
  close(id: string): boolean {
    return this.lanes.delete(id);
  }
  /** Zwraca wszystkie otwarte tory. */
  list(): Lane[] {
    return [...this.lanes.values()];
  }
  /** Zwraca tory należące do danego agenta. */
  byAgent(agentId: AgentId): Lane[] {
    return [...this.lanes.values()].filter((lane) => lane.agentId === agentId);
  }
}

export { LaneManager };
export type { Lane };
