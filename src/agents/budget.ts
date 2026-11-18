// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł rozliczania budżetu agenta. Odpowiada za sumowanie zużycia i wskazanie
// przekroczonych pól; nie wymusza limitów, bo budżet domyślnie jest nieograniczony.

import type { Budget, Spent } from "./types.ts";

// --- Tworzenie i sumowanie zużycia ---
function emptySpent(): Spent {
  return { tokens: 0, costUsd: 0, toolCalls: 0, wallclockSeconds: 0 };
}

function addSpent(base: Spent, delta: Partial<Spent>): Spent {
  return {
    tokens: base.tokens + (delta.tokens ?? 0),
    costUsd: base.costUsd + (delta.costUsd ?? 0),
    toolCalls: base.toolCalls + (delta.toolCalls ?? 0),
    wallclockSeconds: base.wallclockSeconds + (delta.wallclockSeconds ?? 0),
  };
}

// --- Wskazanie pól, które przekroczyły ustawiony budżet ---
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
