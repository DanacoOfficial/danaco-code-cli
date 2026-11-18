// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł kontraktów hooków. Odpowiada za kształt celu, kontekstu, decyzji, handlera
// oraz wyniku złożonego z przebiegu całego łańcucha hooków.

import type { Clock } from "../shared/index.ts";
import type { ViewModel } from "../view/view-model.ts";
import type { HookEvent } from "./events.ts";
import type { HookSite } from "./sites.ts";

// --- Cel, kontekst i decyzja pojedynczego hooka ---
/** Cel hooka: zdarzenie cyklu pracy albo nazwa punktu rozszerzenia. */
type HookTarget = HookEvent | HookSite;

/** Rozstrzygnięcie handlera wobec działania: zezwól, odmów, zapytaj albo przepuść. */
type HookAction = "allow" | "deny" | "ask" | "passthrough";

/** Kontekst handlera: cel, sesja, sygnał anulowania, zegar i tryb twardego limitu czasu. */
interface HookContext {
  target: HookTarget;
  sessionId: string;
  signal: AbortSignal;
  clock: Clock;
  hardKillOnBudget: boolean;
}

/**
 * Zwrot handlera: rozstrzygnięcie, zmienione wejście, powód i opcjonalny widok. Pole `context`
 * to tekst dołączany do kontekstu modelu, a `notice` to komunikat dla operatora.
 */
interface HookDecision {
  action?: HookAction;
  mutatedInput?: unknown;
  reason?: string;
  view?: ViewModel;
  context?: string;
  notice?: string;
}

// --- Handler, rejestracja i wynik łańcucha ---
/** Handler hooka: nazwa, znacznik rdzenia, limit czasu i funkcja uruchamiana na ładunku. */
interface HookHandler {
  name: string;
  isCore?: boolean;
  budgetMs: number;
  run(payload: unknown, context: HookContext): Promise<HookDecision | void> | HookDecision | void;
}

/** Przypisanie handlera do wskazanego celu. */
interface HookRegistration {
  target: HookTarget;
  handler: HookHandler;
}

/**
 * Wynik przebiegu łańcucha: rozstrzygnięcie, końcowe wejście, zebrane widoki, powód, teksty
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
