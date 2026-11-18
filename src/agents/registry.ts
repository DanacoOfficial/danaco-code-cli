// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Rejestr statusów agentów sesji. Każda zmiana statusu jest zgłaszana jako zdarzenie, dzięki czemu
// interfejs i rdzeń na bieżąco widzą stan wszystkich agentów bez odpytywania rejestru.

import { createSignal } from "../shared/index.ts";
import type { Signal } from "../shared/index.ts";
import type { AgentId, AgentStatus } from "./types.ts";

type AgentEventType = "registered" | "updated" | "removed";

interface AgentEvent {
  type: AgentEventType;
  id: AgentId;
  status: AgentStatus | undefined;
}

class AgentRegistry {
  private readonly agents: Map<AgentId, AgentStatus>;
  readonly changed: Signal<[AgentEvent]>;
  constructor() {
    this.agents = new Map();
    this.changed = createSignal<[AgentEvent]>();
  }
  register(status: AgentStatus): void {
    this.agents.set(status.id, status);
    this.changed.emit({ type: "registered", id: status.id, status });
  }
  update(id: AgentId, patch: Partial<AgentStatus>): AgentStatus | undefined {
    const current = this.agents.get(id);
    if (!current) return undefined;
    const next = { ...current, ...patch };
    this.agents.set(id, next);
    this.changed.emit({ type: "updated", id, status: next });
    return next;
  }
  get(id: AgentId): AgentStatus | undefined {
    return this.agents.get(id);
  }
  list(): AgentStatus[] {
    return [...this.agents.values()];
  }
  remove(id: AgentId): boolean {
    const existed = this.agents.delete(id);
    if (existed) this.changed.emit({ type: "removed", id, status: undefined });
    return existed;
  }
}

export { AgentRegistry };
export type { AgentEvent, AgentEventType };
