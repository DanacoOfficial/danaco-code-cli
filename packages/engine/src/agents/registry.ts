// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/agents/registry.ts
// Responsibility:   moduł prowadzi rejestr statusów agentów sesji i zgłasza każdą zmianę statusu jako zdarzenie, dzięki czemu interfejs oraz rdzeń obserwują stan wszystkich agentów bez cyklicznego odpytywania rejestru.
// Dependencies:     konstruktor sygnału oraz typ Signal z modułu shared; typy AgentId oraz AgentStatus z modułu agents/types.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { createSignal } from "@danaco-code-cli/shared/index.ts";
import type { Signal } from "@danaco-code-cli/shared/index.ts";
import type { AgentId, AgentStatus } from "./types.ts";

/** Rodzaj zdarzenia rejestru: zarejestrowanie, aktualizacja lub usunięcie statusu agenta. */
type AgentEventType = "registered" | "updated" | "removed";

/**
 * Zdarzenie rejestru opisujące rodzaj zmiany, identyfikator agenta oraz jego status po zmianie;
 * status przyjmuje wartość undefined przy usunięciu.
 */
interface AgentEvent {
  type: AgentEventType;
  id: AgentId;
  status: AgentStatus | undefined;
}

/**
 * Rejestr statusów agentów utrzymywany w pamięci, emitujący zdarzenie przy każdej zmianie
 * stanu i udostępniający operacje rejestracji, aktualizacji, odczytu oraz usuwania.
 */
class AgentRegistry {
  private readonly agents: Map<AgentId, AgentStatus>;
  readonly changed: Signal<[AgentEvent]>;
  constructor() {
    this.agents = new Map();
    this.changed = createSignal<[AgentEvent]>();
  }
  /**
   * Rejestruje status agenta i emituje zdarzenie typu registered.
   *
   * @param status Status agenta do zarejestrowania.
   * @remarks Metoda modyfikuje rejestr i emituje zdarzenie zmiany.
   */
  register(status: AgentStatus): void {
    this.agents.set(status.id, status);
    this.changed.emit({ type: "registered", id: status.id, status });
  }
  /**
   * Aktualizuje status agenta przez nałożenie łatki i emituje zdarzenie typu updated.
   *
   * @param id Identyfikator agenta podlegającego aktualizacji.
   * @param patch Cząstkowy zestaw pól statusu do nałożenia.
   * @returns Zaktualizowany status lub wartość undefined, gdy agent nie istnieje w rejestrze.
   * @remarks Przy istniejącym agencie metoda modyfikuje rejestr i emituje zdarzenie zmiany.
   */
  update(id: AgentId, patch: Partial<AgentStatus>): AgentStatus | undefined {
    const current = this.agents.get(id);
    if (!current) return undefined;
    const next = { ...current, ...patch };
    this.agents.set(id, next);
    this.changed.emit({ type: "updated", id, status: next });
    return next;
  }
  /**
   * Zwraca status agenta o podanym identyfikatorze.
   *
   * @param id Identyfikator poszukiwanego agenta.
   * @returns Status agenta lub wartość undefined, gdy agent nie istnieje w rejestrze.
   */
  get(id: AgentId): AgentStatus | undefined {
    return this.agents.get(id);
  }
  /**
   * Zwraca listę statusów wszystkich zarejestrowanych agentów.
   *
   * @returns Nowa tablica zawierająca statusy wszystkich agentów w rejestrze.
   */
  list(): AgentStatus[] {
    return [...this.agents.values()];
  }
  /**
   * Usuwa status agenta z rejestru i emituje zdarzenie typu removed, gdy agent istniał.
   *
   * @param id Identyfikator agenta do usunięcia.
   * @returns Wartość prawdziwa, gdy agent istniał i został usunięty; w przeciwnym razie fałszywa.
   * @remarks Przy istniejącym agencie metoda modyfikuje rejestr i emituje zdarzenie zmiany.
   */
  remove(id: AgentId): boolean {
    const existed = this.agents.delete(id);
    if (existed) this.changed.emit({ type: "removed", id, status: undefined });
    return existed;
  }
}

export { AgentRegistry };
export type { AgentEvent, AgentEventType };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
