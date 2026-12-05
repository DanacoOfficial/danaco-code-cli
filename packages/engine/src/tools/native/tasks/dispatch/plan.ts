// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/tasks/dispatch/plan.ts
// Responsibility:   moduł wybiera zadania do przekazania według filtrów, priorytetu, rozłączności zakresów zapisu, budżetu łącznego i limitu agentów, uzasadnia każde pominięcie oraz wyznacza odcisk planu rozstrzygający jego aktualność.
// Dependencies:     moduł korzysta z modułu ports oraz z modułu systemu operacyjnego node:crypto.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { createHash } from "node:crypto";
import { scopesOverlap } from "./ports.ts";
import type { TaskCard, TaskPriority } from "./ports.ts";

/** To opcje planowania przekazania: wybór zadań, znaczniki, najniższy priorytet, liczba agentów oraz limity budżetu. */
interface DispatchOptions {
  tasks: string[] | null;
  tags: string[];
  minPriority: TaskPriority;
  maxAgents: number;
  budgetPerTask: number;
  budgetCap: number;
  budgetTotal: number;
  defaultScope: string[];
  readOnly: boolean;
}

/** To przydział zaplanowany dla zadania: karta zadania, zakres zapisu i budżet w dolarach. */
interface Assignment {
  task: TaskCard;
  scope: string[];
  budget_usd: number;
}

/** To zadanie odroczone w planie wraz z przyczyną odroczenia. */
interface Deferred {
  id: string;
  reason: string;
}

/** To zakres zapisu już zajęty: przez pracującego agenta albo przez zadanie wybrane wcześniej. */
interface Occupied {
  label: string;
  scope: string[];
}

/** To plan przekazania: przydziały wybrane do wykonania oraz zadania odroczone. */
interface DispatchPlan {
  selected: Assignment[];
  deferred: Deferred[];
}

/** To dane wejściowe planowania: zadania gotowe, wyszukiwanie zadania po identyfikatorze, zajęte zakresy zapisu, zaangażowany budżet i opcje. */
interface PlanInput {
  ready: TaskCard[];
  lookup(id: string): TaskCard | undefined;
  occupied: Occupied[];
  committedUsd: number;
  options: DispatchOptions;
}

/** Ranga priorytetu przy planowaniu przekazania; większa wartość oznacza wyższy priorytet. */
const PRIORITY_RANK: Record<TaskPriority, number> = { low: 0, normal: 1, high: 2, urgent: 3 };

function byPriorityThenNumber(left: TaskCard, right: TaskCard): number {
  return PRIORITY_RANK[right.priority] - PRIORITY_RANK[left.priority] || Number(left.id) - Number(right.id);
}

function notReady(input: PlanInput): Deferred[] {
  const readyIds = new Set(input.ready.map((task) => task.id));
  return (input.options.tasks ?? [])
    .filter((id) => !readyIds.has(id))
    .map((id) => {
      const task = input.lookup(id);
      return { id, reason: task === undefined ? "nie istnieje" : "nie jest gotowe (status " + task.status + ")" };
    });
}

function matchesFilters(task: TaskCard, options: DispatchOptions): boolean {
  if (options.tasks !== null && !options.tasks.includes(task.id)) return false;
  if (options.tags.length > 0 && !options.tags.some((tag) => task.tags.includes(tag))) return false;
  return PRIORITY_RANK[task.priority] >= PRIORITY_RANK[options.minPriority];
}

function taskBudget(task: TaskCard, options: DispatchOptions): number {
  const wanted = task.budget_usd > 0 ? task.budget_usd : options.budgetPerTask;
  return options.budgetCap > 0 && (wanted === 0 || wanted > options.budgetCap) ? options.budgetCap : wanted;
}

function scopeProblem(scope: string[], occupied: Occupied[], readOnly: boolean): string | null {
  if (scope.length === 0) return readOnly ? null : "brak write_scope";
  const relative = scope.find((path) => !path.startsWith("/"));
  if (relative !== undefined) return "write_scope względny: " + relative;
  const taken = occupied.find((item) => item.scope.some((other) => scope.some((path) => scopesOverlap(path, other))));
  return taken === undefined ? null : "kolizja zakresu z " + taken.label;
}

function budgetProblem(budget: number, committed: number, options: DispatchOptions): string | null {
  if (options.budgetTotal === 0) return null;
  if (budget === 0) return "brak budżetu zadania przy limicie łącznym";
  return committed + budget > options.budgetTotal + 1e-9 ? "budżet łączny wyczerpany" : null;
}

/**
 * Wybiera zadania do przekazania: filtr, kolejność według priorytetu i numeru, rozłączność zakresów zapisu,
 * budżet łączny i limit agentów. Każde zadanie pominięte dostaje powód.
 */
function planDispatch(input: PlanInput): DispatchPlan {
  const { options } = input;
  const selected: Assignment[] = [];
  const deferred = notReady(input);
  const occupied = [...input.occupied];
  let committed = input.committedUsd;
  for (const task of input.ready.filter((item) => matchesFilters(item, options)).sort(byPriorityThenNumber)) {
    const scope = task.write_scope.length > 0 ? task.write_scope : options.defaultScope;
    const budget = taskBudget(task, options);
    const reason =
      (task.owner === "" ? null : "przypisane: " + task.owner) ??
      scopeProblem(scope, occupied, options.readOnly) ??
      budgetProblem(budget, committed, options) ??
      (selected.length >= options.maxAgents ? "limit agentów (" + options.maxAgents + ")" : null);
    if (reason !== null) {
      deferred.push({ id: task.id, reason });
      continue;
    }
    selected.push({ task, scope, budget_usd: budget });
    occupied.push({ label: "zadaniem #" + task.id, scope });
    committed += budget;
  }
  return { selected, deferred };
}

/** Odcisk planu: zmiana zbioru zadań, zakresu albo budżetu między podglądem a wykonaniem unieważnia plan. */
function planFingerprint(plan: DispatchPlan): string {
  const basis = plan.selected.map((item) => [item.task.id, item.task.subject, item.scope, item.budget_usd]);
  return createHash("sha256").update(JSON.stringify(basis)).digest("hex").slice(0, 16);
}

export { PRIORITY_RANK, planDispatch, planFingerprint };
export type { DispatchOptions, Assignment, Deferred, Occupied, DispatchPlan, PlanInput };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
