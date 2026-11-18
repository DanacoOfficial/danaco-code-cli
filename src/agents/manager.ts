// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł menedżera agentów. Odpowiada za pełny cykl życia agenta sterowany z interfejsu: tworzenie,
// uruchomienie, pauzę, wznowienie i zatrzymanie oraz za zapis zużycia, pulsu i błędów.

import { newId, systemClock } from "../shared/index.ts";
import type { Clock } from "../shared/index.ts";
import { AgentRegistry } from "./registry.ts";
import { transition } from "./lifecycle.ts";
import { addSpent, emptySpent } from "./budget.ts";
import type { RunnerPort } from "./contracts.ts";
import type { AgentId, AgentSpec, AgentState, AgentStatus, Spent } from "./types.ts";

// --- Zależności menedżera ---
/** Zależności menedżera: rejestr statusów, port wykonawcy i opcjonalny zegar. */
interface ManagerDeps {
  registry: AgentRegistry;
  runner: RunnerPort;
  clock?: Clock;
}

// --- Menedżer cyklu życia agentów ---
/** Menedżer sterujący cyklem życia agentów przez rejestr, maszynę stanów i wykonawcę. */
class AgentManager {
  private readonly registry: AgentRegistry;
  private readonly runner: RunnerPort;
  private readonly clock: Clock;
  /** Przyjmuje zależności; bez zegara używa zegara systemowego. */
  constructor(deps: ManagerDeps) {
    this.registry = deps.registry;
    this.runner = deps.runner;
    this.clock = deps.clock ?? systemClock;
  }
  /** Tworzy agenta w stanie created, rejestruje go i zwraca jego status. */
  create(spec: AgentSpec): AgentStatus {
    const status: AgentStatus = {
      id: newId("agent-a"),
      state: "created",
      spec,
      spent: emptySpent(),
      createdAt: this.clock.now(),
    };
    this.registry.register(status);
    return status;
  }
  /** Uruchamia agenta: przechodzi w running i startuje wykonawcę z podpiętymi zdarzeniami. */
  start(id: AgentId): AgentStatus | undefined {
    return this.move(
      id,
      "running",
      (status) => {
        this.runner.start(id, status.spec, {
          onSpent: (delta) => this.recordSpent(id, delta),
          onHeartbeat: () => this.registry.update(id, { lastHeartbeat: this.clock.now() }),
          onDone: () => this.move(id, "done", () => {}, { endedAt: this.clock.now() }),
          onFailed: (error) => this.fail(id, error),
        });
      },
      { startedAt: this.clock.now() },
    );
  }
  /** Wstrzymuje agenta i powiadamia wykonawcę. */
  pause(id: AgentId): AgentStatus | undefined {
    return this.move(id, "paused", () => this.runner.pause(id));
  }
  /** Wznawia wstrzymanego agenta i powiadamia wykonawcę. */
  resume(id: AgentId): AgentStatus | undefined {
    return this.move(id, "running", () => this.runner.resume(id));
  }
  /** Zatrzymuje agenta i powiadamia wykonawcę. */
  stop(id: AgentId): AgentStatus | undefined {
    return this.move(id, "stopping", () => this.runner.stop(id));
  }
  /** Zwraca status agenta albo undefined. */
  get(id: AgentId): AgentStatus | undefined {
    return this.registry.get(id);
  }
  /** Zwraca statusy wszystkich agentów. */
  list(): AgentStatus[] {
    return this.registry.list();
  }
  /** Wykonuje przejście stanu, zapisuje je i uruchamia efekt uboczny; cofa przy niedozwolonym. */
  private move(
    id: AgentId,
    to: AgentState,
    effect: (status: AgentStatus) => void,
    extra?: Partial<AgentStatus>,
  ): AgentStatus | undefined {
    const current = this.registry.get(id);
    if (!current) return undefined;
    const result = transition(current, to);
    if (!result.ok) return undefined;
    const updated = this.registry.update(id, { state: to, ...(extra ?? {}) });
    if (updated) effect(updated);
    return updated;
  }
  /** Dolicza cząstkowe zużycie agenta do jego statusu. */
  private recordSpent(id: AgentId, delta: Partial<Spent>): void {
    const current = this.registry.get(id);
    if (!current) return;
    this.registry.update(id, { spent: addSpent(current.spent, delta) });
  }
  /** Przenosi agenta w stan failed z komunikatem błędu i znacznikiem zakończenia. */
  private fail(id: AgentId, error: string): void {
    const current = this.registry.get(id);
    if (!current) return;
    const result = transition(current, "failed");
    if (!result.ok) return;
    this.registry.update(id, { state: "failed", error, endedAt: this.clock.now() });
  }
}

export { AgentManager };
export type { ManagerDeps };
