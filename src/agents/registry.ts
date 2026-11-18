// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł rejestru agentów sesji. Odpowiada za przechowywanie statusów agentów i za emisję zdarzeń
// zmiany, aby interfejs i rdzeń mogły obserwować flotę na żywo.

import { createSignal } from "../shared/index.ts";
import type { Signal } from "../shared/index.ts";
import type { AgentId, AgentStatus } from "./types.ts";

// --- Zdarzenie zmiany w rejestrze ---
/** Rodzaj zdarzenia rejestru: rejestracja, aktualizacja albo usunięcie agenta. */
type AgentEventType = "registered" | "updated" | "removed";

/** Zdarzenie zmiany: rodzaj, identyfikator agenta i jego status (brak przy usunięciu). */
interface AgentEvent {
  type: AgentEventType;
  id: AgentId;
  status: AgentStatus | undefined;
}

// --- Rejestr statusów agentów ---
/** Rejestr statusów agentów z sygnałem zmian; obserwatorzy dostają zdarzenie przy każdej zmianie. */
class AgentRegistry {
  private readonly agents: Map<AgentId, AgentStatus>;
  readonly changed: Signal<[AgentEvent]>;
  /** Tworzy pusty rejestr wraz z sygnałem zmian. */
  constructor() {
    this.agents = new Map();
    this.changed = createSignal<[AgentEvent]>();
  }
  /** Zapisuje status agenta i emituje zdarzenie rejestracji. */
  register(status: AgentStatus): void {
    this.agents.set(status.id, status);
    this.changed.emit({ type: "registered", id: status.id, status });
  }
  /** Scala łatkę ze statusem; zwraca nowy status albo undefined, gdy agenta nie ma. */
  update(id: AgentId, patch: Partial<AgentStatus>): AgentStatus | undefined {
    const current = this.agents.get(id);
    if (!current) return undefined;
    const next = { ...current, ...patch };
    this.agents.set(id, next);
    this.changed.emit({ type: "updated", id, status: next });
    return next;
  }
  /** Zwraca status agenta albo undefined. */
  get(id: AgentId): AgentStatus | undefined {
    return this.agents.get(id);
  }
  /** Zwraca statusy wszystkich agentów. */
  list(): AgentStatus[] {
    return [...this.agents.values()];
  }
  /** Usuwa agenta; przy sukcesie emituje zdarzenie usunięcia. */
  remove(id: AgentId): boolean {
    const existed = this.agents.delete(id);
    if (existed) this.changed.emit({ type: "removed", id, status: undefined });
    return existed;
  }
}

export { AgentRegistry };
export type { AgentEvent, AgentEventType };
