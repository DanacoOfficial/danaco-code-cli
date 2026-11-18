// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Rozliczanie zużycia zasobów przez agenta. Moduł tylko sumuje zużycie i wskazuje przekroczone
// miary; limitów nie wymusza, ponieważ domyślnie budżet agenta jest nieograniczony.

import type { Budget, Spent } from "./types.ts";

function emptySpent(): Spent {
  return { tokens: 0, costUsd: 0, toolCalls: 0, wallclockSeconds: 0 };
}

/** Brakujące miary w zużyciu cząstkowym traktujemy jak zero. */
function addSpent(base: Spent, delta: Partial<Spent>): Spent {
  return {
    tokens: base.tokens + (delta.tokens ?? 0),
    costUsd: base.costUsd + (delta.costUsd ?? 0),
    toolCalls: base.toolCalls + (delta.toolCalls ?? 0),
    wallclockSeconds: base.wallclockSeconds + (delta.wallclockSeconds ?? 0),
  };
}

/** Bez ustawionego budżetu wynik jest pustą listą. */
function exceededFields(spent: Spent, budget: Budget | undefined): string[] {
  if (!budget) return [];
  const over: string[] = [];
  if (budget.tokens !== undefined && spent.tokens > budget.tokens) over.push("tokens");
  if (budget.costUsd !== undefined && spent.costUsd > budget.costUsd) over.push("costUsd");
  if (budget.toolCalls !== undefined && spent.toolCalls > budget.toolCalls) over.push("toolCalls");
  if (budget.wallclockSeconds !== undefined && spent.wallclockSeconds > budget.wallclockSeconds) {
    over.push("wallclockSeconds");
  }
  return over;
}

export { emptySpent, addSpent, exceededFields };
