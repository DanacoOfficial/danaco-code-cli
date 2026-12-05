// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/agents/manager.ts
// Responsibility:   moduł udostępnia menedżera agentów, który łączy rejestr statusów, maszynę stanów oraz wykonawcę, tak aby stan agenta zawsze odpowiadał jego faktycznej pracy. Warstwa interfejsu steruje agentem wyłącznie za pośrednictwem menedżera.
// Dependencies:     generator identyfikatorów i zegar systemowy z modułu shared; rejestr statusów, maszyna stanów i rozliczanie zużycia z modułów sektora agentów; port wykonawcy oraz typy agentów.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { newId, systemClock } from "@danaco-code-cli/shared/index.ts";
import type { Clock } from "@danaco-code-cli/shared/index.ts";
import { AgentRegistry } from "./registry.ts";
import { transition } from "./lifecycle.ts";
import { addSpent, emptySpent } from "./budget.ts";
import type { RunnerPort } from "./contracts.ts";
import type { AgentId, AgentSpec, AgentState, AgentStatus, Spent } from "./types.ts";

/** Zależności menedżera agentów: rejestr statusów, port wykonawcy oraz opcjonalny zegar. */
interface ManagerDeps {
  registry: AgentRegistry;
  runner: RunnerPort;
  clock?: Clock;
}

/**
 * Menedżer agentów zarządzający cyklem życia agentów: tworzy status, uruchamia wykonawcę,
 * wstrzymuje, wznawia oraz zatrzymuje agentów, a także rejestruje ich zużycie i błędy.
 */
class AgentManager {
  private readonly registry: AgentRegistry;
  private readonly runner: RunnerPort;
  private readonly clock: Clock;
  /**
   * Inicjuje menedżera przekazanymi zależnościami.
   *
   * @param deps Zależności menedżera; przy braku zegara stosowany jest zegar systemowy.
   */
  constructor(deps: ManagerDeps) {
    this.registry = deps.registry;
    this.runner = deps.runner;
    this.clock = deps.clock ?? systemClock;
  }
  /**
   * Tworzy nowy status agenta w stanie początkowym i rejestruje go w rejestrze statusów.
   *
   * @param spec Specyfikacja tworzonego agenta.
   * @returns Utworzony status agenta z nadanym identyfikatorem i zerowym zużyciem.
   * @remarks Metoda modyfikuje rejestr statusów i emituje zdarzenie rejestracji.
   */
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
  /**
   * Uruchamia agenta, przeprowadza przejście do stanu pracy i podłącza zdarzenia zwrotne wykonawcy.
   *
   * @param id Identyfikator agenta do uruchomienia.
   * @returns Zaktualizowany status agenta albo wartość undefined, gdy agent nie istnieje lub
   *   przejście jest niedozwolone.
   * @remarks Metoda modyfikuje rejestr statusów i uruchamia wykonawcę.
   */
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
  /**
   * Wstrzymuje pracę agenta i przeprowadza przejście do stanu wstrzymania.
   *
   * @param id Identyfikator agenta do wstrzymania.
   * @returns Zaktualizowany status albo wartość undefined, gdy przejście jest niemożliwe.
   * @remarks Metoda modyfikuje rejestr statusów i powiadamia wykonawcę.
   */
  pause(id: AgentId): AgentStatus | undefined {
    return this.move(id, "paused", () => this.runner.pause(id));
  }
  /**
   * Wznawia pracę wstrzymanego agenta i przeprowadza przejście do stanu pracy.
   *
   * @param id Identyfikator agenta do wznowienia.
   * @returns Zaktualizowany status albo wartość undefined, gdy przejście jest niemożliwe.
   * @remarks Metoda modyfikuje rejestr statusów i powiadamia wykonawcę.
   */
  resume(id: AgentId): AgentStatus | undefined {
    return this.move(id, "running", () => this.runner.resume(id));
  }
  /**
   * Zatrzymuje agenta i przeprowadza przejście do stanu zatrzymywania.
   *
   * @param id Identyfikator agenta do zatrzymania.
   * @returns Zaktualizowany status albo wartość undefined, gdy przejście jest niemożliwe.
   * @remarks Metoda modyfikuje rejestr statusów i powiadamia wykonawcę.
   */
  stop(id: AgentId): AgentStatus | undefined {
    return this.move(id, "stopping", () => this.runner.stop(id));
  }
  /**
   * Zwraca bieżący status agenta o podanym identyfikatorze.
   *
   * @param id Identyfikator poszukiwanego agenta.
   * @returns Status agenta albo wartość undefined, gdy agent nie istnieje.
   */
  get(id: AgentId): AgentStatus | undefined {
    return this.registry.get(id);
  }
  /**
   * Zwraca statusy wszystkich zarejestrowanych agentów.
   *
   * @returns Lista statusów wszystkich agentów.
   */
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
