// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/agents/lanes.ts
// Responsibility:   moduł prowadzi ewidencję torów uruchomienia agentów — osobnej, zagnieżdżonej i sąsiedniej sesji oraz kopii sesji — umożliwiając otwieranie, zamykanie oraz wyszukiwanie torów.
// Dependencies:     generator identyfikatorów z modułu shared; typy AgentId oraz LaunchMode z modułu agents/types.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { newId } from "@danaco-code-cli/shared/index.ts";
import type { AgentId, LaunchMode } from "./types.ts";

/**
 * Opis pojedynczego toru uruchomienia agenta: jego identyfikator, tryb uruchomienia,
 * identyfikator agenta oraz opcjonalny identyfikator sesji nadrzędnej.
 */
interface Lane {
  id: string;
  mode: LaunchMode;
  agentId: AgentId;
  parentSessionId: string | undefined;
}

/**
 * Rejestr torów uruchomienia agentów utrzymywany w pamięci, udostępniający operacje otwarcia,
 * zamknięcia oraz wyszukiwania torów.
 */
class LaneManager {
  private readonly lanes: Map<string, Lane>;
  constructor() {
    this.lanes = new Map();
  }
  /**
   * Otwiera nowy tór uruchomienia dla wskazanego agenta i rejestruje go w ewidencji.
   *
   * @param mode Tryb uruchomienia nowego toru.
   * @param agentId Identyfikator agenta przypisanego do toru.
   * @param parentSessionId Opcjonalny identyfikator sesji nadrzędnej.
   * @returns Utworzony tór z nadanym unikatowym identyfikatorem.
   * @remarks Metoda modyfikuje wewnętrzną ewidencję torów.
   */
  open(mode: LaunchMode, agentId: AgentId, parentSessionId?: string): Lane {
    const lane: Lane = { id: newId("lane-"), mode, agentId, parentSessionId };
    this.lanes.set(lane.id, lane);
    return lane;
  }
  /**
   * Zamyka i usuwa z ewidencji tór o podanym identyfikatorze.
   *
   * @param id Identyfikator toru do zamknięcia.
   * @returns Wartość prawdziwa, gdy tór istniał i został usunięty; w przeciwnym razie fałszywa.
   * @remarks Metoda modyfikuje wewnętrzną ewidencję torów.
   */
  close(id: string): boolean {
    return this.lanes.delete(id);
  }
  /**
   * Zwraca listę wszystkich aktualnie otwartych torów.
   *
   * @returns Nowa tablica zawierająca wszystkie zarejestrowane tory.
   */
  list(): Lane[] {
    return [...this.lanes.values()];
  }
  /**
   * Zwraca tory przypisane do wskazanego agenta.
   *
   * @param agentId Identyfikator agenta, dla którego wyszukiwane są tory.
   * @returns Nowa tablica torów przypisanych do podanego agenta.
   */
  byAgent(agentId: AgentId): Lane[] {
    return [...this.lanes.values()].filter((lane) => lane.agentId === agentId);
  }
}

export { LaneManager };
export type { Lane };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
