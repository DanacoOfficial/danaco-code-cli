// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Ewidencja torów uruchomienia agentów. Tor określa, gdzie agent pracuje: w osobnej sesji, w sesji
// zagnieżdżonej, w kopii bieżącej sesji albo obok niej w tej samej sesji.

import { newId } from "../shared/index.ts";
import type { AgentId, LaunchMode } from "./types.ts";

interface Lane {
  id: string;
  mode: LaunchMode;
  agentId: AgentId;
  parentSessionId: string | undefined;
}

class LaneManager {
  private readonly lanes: Map<string, Lane>;
  constructor() {
    this.lanes = new Map();
  }
  open(mode: LaunchMode, agentId: AgentId, parentSessionId?: string): Lane {
    const lane: Lane = { id: newId("lane-"), mode, agentId, parentSessionId };
    this.lanes.set(lane.id, lane);
    return lane;
  }
  close(id: string): boolean {
    return this.lanes.delete(id);
  }
  list(): Lane[] {
    return [...this.lanes.values()];
  }
  byAgent(agentId: AgentId): Lane[] {
    return [...this.lanes.values()].filter((lane) => lane.agentId === agentId);
  }
}

export { LaneManager };
export type { Lane };
