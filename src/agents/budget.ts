// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// Danaco Code — moduł agents/budget.
//
// Odpowiedzialność: moduł udostępnia funkcje rozliczania zużycia zasobów przez agenta,
// obejmujące utworzenie pustego rejestru zużycia, sumowanie przyrostów zużycia oraz
// ustalenie miar przekraczających przydzielony budżet. Limity nie są wymuszane w tym
// module, ponieważ domyślny budżet pozostaje nieograniczony.
//
// Zależności: typy Budget oraz Spent z modułu agents/types.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import type { Budget, Spent } from "./types.ts";

/**
 * Tworzy pusty rejestr zużycia, w którym wszystkie miary przyjmują wartość zero.
 *
 * Funkcja nie przyjmuje parametrów.
 *
 * @returns Rejestr zużycia, w którym liczba tokenów, koszt w dolarach, liczba wywołań
 *   narzędzi oraz czas zegarowy są równe zero.
 * @remarks Funkcja jest czysta i nie wywołuje efektów ubocznych ani nie zgłasza błędów.
 */
function emptySpent(): Spent {
  return { tokens: 0, costUsd: 0, toolCalls: 0, wallclockSeconds: 0 };
}

/**
 * Sumuje bazowy rejestr zużycia z przyrostem cząstkowym, w którym brakujące miary
 * są traktowane jak wartość zero.
 *
 * @param base Bazowy rejestr zużycia stanowiący punkt wyjścia sumowania.
 * @param delta Cząstkowy przyrost zużycia; pominięte miary przyjmują wartość zero.
 * @returns Nowy rejestr zużycia będący sumą miar bazowych i przyrostowych.
 * @remarks Funkcja jest czysta, nie modyfikuje argumentów i nie zgłasza błędów.
 */
function addSpent(base: Spent, delta: Partial<Spent>): Spent {
  return {
    tokens: base.tokens + (delta.tokens ?? 0),
    costUsd: base.costUsd + (delta.costUsd ?? 0),
    toolCalls: base.toolCalls + (delta.toolCalls ?? 0),
    wallclockSeconds: base.wallclockSeconds + (delta.wallclockSeconds ?? 0),
  };
}

/**
 * Ustala nazwy miar zużycia, które przekroczyły odpowiadające im limity budżetu.
 *
 * @param spent Rejestr dotychczasowego zużycia podlegający ocenie.
 * @param budget Opcjonalny budżet z limitami miar; wartość undefined oznacza brak limitów.
 * @returns Lista nazw miar przekraczających przypisany limit; lista pusta, gdy budżet nie
 *   jest określony lub żadna miara nie przekracza limitu.
 * @remarks Funkcja jest czysta i nie zgłasza błędów.
 */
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

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
