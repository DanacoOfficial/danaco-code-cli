// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/hooks/types.ts
// Responsibility:   moduł definiuje kontrakty warstwy hooków: cel hooka, kontekst wykonania, decyzję handlera, sam handler, jego przypisanie do celu oraz wynik złożony z całego łańcucha handlerów.
// Dependencies:     zegar systemowy, model widoku oraz typy zdarzeń i punktów rozszerzenia hooków.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { Clock } from "@danaco-code-cli/shared/index.ts";
import type { ViewModel } from "../view/view-model.ts";
import type { HookEvent } from "./events.ts";
import type { HookSite } from "./sites.ts";

/** To cel hooka: zdarzenie cyklu pracy albo nazwa punktu rozszerzenia. */
type HookTarget = HookEvent | HookSite;

/** To rozstrzygnięcie handlera wobec działania: zezwól, odmów, zapytaj albo przepuść. */
type HookAction = "allow" | "deny" | "ask" | "passthrough";

/** To kontekst handlera: cel, sesja, sygnał anulowania, zegar i tryb twardego limitu czasu. */
interface HookContext {
  target: HookTarget;
  sessionId: string;
  signal: AbortSignal;
  clock: Clock;
  hardKillOnBudget: boolean;
}

/**
 * To zwrot handlera: rozstrzygnięcie, zmienione wejście, powód i opcjonalny widok. Pole `context`
 * to tekst dołączany do kontekstu modelu, a `notice` to komunikat dla operatora.
 */
interface HookDecision {
  action?: HookAction;
  mutatedInput?: unknown;
  reason?: string;
  view?: ViewModel;
  context?: string;
  notice?: string;
  variables?: Record<string, string | null>;
  title?: string;
}

/** To handler hooka: nazwa, znacznik rdzenia, limit czasu i funkcja uruchamiana na ładunku. */
interface HookHandler {
  name: string;
  isCore?: boolean;
  budgetMs: number;
  run(payload: unknown, context: HookContext): Promise<HookDecision | void> | HookDecision | void;
}

/** To przypisanie handlera do wskazanego celu. */
interface HookRegistration {
  target: HookTarget;
  handler: HookHandler;
}

/**
 * To wynik przebiegu łańcucha: rozstrzygnięcie, końcowe wejście, zebrane widoki, powód, teksty
 * kontekstu dla modelu i komunikaty dla operatora. Pole `explicit` jest prawdziwe, gdy jakiś
 * handler wydał jawne rozstrzygnięcie; bez niego `allow` oznacza tylko brak sprzeciwu.
 */
interface DispatchResult {
  action: HookAction;
  input: unknown;
  views: ViewModel[];
  reason?: string;
  contexts: string[];
  notices: string[];
  explicit: boolean;
  variables?: Record<string, string | null>;
  title?: string;
}

export type {
  HookTarget,
  HookAction,
  HookContext,
  HookDecision,
  HookHandler,
  HookRegistration,
  DispatchResult,
};

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
