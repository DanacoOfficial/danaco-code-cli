// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Menedżer agentów. Interfejs steruje agentem wyłącznie przez menedżera, który łączy rejestr
// statusów, maszynę stanów i wykonawcę, aby stan agenta zawsze odpowiadał jego faktycznej pracy.

import { newId, systemClock } from "../shared/index.ts";
import type { Clock } from "../shared/index.ts";
import { AgentRegistry } from "./registry.ts";
import { transition } from "./lifecycle.ts";
import { addSpent, emptySpent } from "./budget.ts";
import type { RunnerPort } from "./contracts.ts";
import type { AgentId, AgentSpec, AgentState, AgentStatus, Spent } from "./types.ts";

interface ManagerDeps {
  registry: AgentRegistry;
  runner: RunnerPort;
  clock?: Clock;
}

class AgentManager {
  private readonly registry: AgentRegistry;
  private readonly runner: RunnerPort;
  private readonly clock: Clock;
  constructor(deps: ManagerDeps) {
    this.registry = deps.registry;
    this.runner = deps.runner;
    this.clock = deps.clock ?? systemClock;
  }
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
  pause(id: AgentId): AgentStatus | undefined {
    return this.move(id, "paused", () => this.runner.pause(id));
  }
  resume(id: AgentId): AgentStatus | undefined {
    return this.move(id, "running", () => this.runner.resume(id));
  }
  stop(id: AgentId): AgentStatus | undefined {
    return this.move(id, "stopping", () => this.runner.stop(id));
  }
  get(id: AgentId): AgentStatus | undefined {
    return this.registry.get(id);
  }
  list(): AgentStatus[] {
    return this.registry.list();
  }
  /** Efekt uboczny jest uruchamiany po zapisaniu przejścia; przejście niedozwolone nie zmienia stanu. */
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
  private recordSpent(id: AgentId, delta: Partial<Spent>): void {
    const current = this.registry.get(id);
    if (!current) return;
    this.registry.update(id, { spent: addSpent(current.spent, delta) });
  }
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
