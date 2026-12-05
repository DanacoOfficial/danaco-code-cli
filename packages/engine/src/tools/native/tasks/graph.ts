// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/tasks/graph.ts
// Responsibility:   moduł wyznacza zadania blokujące i gotowe do podjęcia, wykrywa cykle zależności i podrzędności, wybiera następne zadanie do podjęcia oraz oblicza ścieżkę krytyczną i porządek drzewa zadań.
// Dependencies:     moduł korzysta z modułu model.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { PRIORITY_RANK, isResolved, sortIds } from "./model.ts";
import type { TaskMap, TaskRecord } from "./model.ts";

/** Mapa odwrotna zależności: numer zadania na numery zadań, które na nie czekają. */
function blocksMap(tasks: TaskMap): Record<string, string[]> {
  const map: Record<string, string[]> = {};
  for (const task of Object.values(tasks)) for (const blocker of task.blockedBy) (map[blocker] ??= []).push(task.id);
  return map;
}

/** Otwarte zadania blokujące; zadanie nieistniejące nie blokuje. */
function unresolved(task: TaskRecord, tasks: TaskMap): string[] {
  return task.blockedBy.filter((id) => {
    const blocker = tasks[id];
    return blocker !== undefined && !isResolved(blocker.status);
  });
}

/** Czy zadanie jest gotowe do podjęcia: ma status pending i żadnej otwartej blokady. */
function isReady(task: TaskRecord, tasks: TaskMap): boolean {
  return task.status === "pending" && unresolved(task, tasks).length === 0;
}

/** Szuka cyklu w grafie krawędzi; zwraca numery cyklu albo `null`. */
function cycleIn(tasks: TaskMap, edges: (task: TaskRecord) => string[]): string[] | null {
  const state: Record<string, number> = {};
  const trail: string[] = [];
  const visit = (id: string): string[] | null => {
    if (state[id] === 2) return null;
    if (state[id] === 1) return [...trail.slice(trail.indexOf(id)), id];
    const task = tasks[id];
    if (task === undefined) return null;
    state[id] = 1;
    trail.push(id);
    for (const next of edges(task)) {
      const found = visit(next);
      if (found !== null) return found;
    }
    trail.pop();
    state[id] = 2;
    return null;
  };
  for (const id of sortIds(Object.keys(tasks))) {
    const found = visit(id);
    if (found !== null) return found;
  }
  return null;
}

/** Cykl zależności `blockedBy` albo cykl zadań nadrzędnych; `null`, gdy graf jest poprawny. */
function findCycle(tasks: TaskMap): string[] | null {
  return cycleIn(tasks, (task) => task.blockedBy) ?? cycleIn(tasks, (task) => (task.parent_id === undefined ? [] : [task.parent_id]));
}

/** To liczba otwartych zadań czekających na zadanie bezpośrednio albo pośrednio. */
function unblocksCount(id: string, tasks: TaskMap, blocks: Record<string, string[]>): number {
  const seen = new Set<string>();
  const queue = [id];
  for (let current = queue.pop(); current !== undefined; current = queue.pop()) {
    for (const waiting of blocks[current] ?? []) {
      const task = tasks[waiting];
      if (task === undefined || isResolved(task.status) || seen.has(waiting)) continue;
      seen.add(waiting);
      queue.push(waiting);
    }
  }
  return seen.size;
}

/** To zadanie wybrane do podjęcia w następnej kolejności wraz z uzasadnieniem wyboru. */
interface NextChoice {
  task: TaskRecord;
  reason: string;
}

function dueKey(task: TaskRecord): string {
  return task.due ?? "9999";
}

/** To jedno zadanie do podjęcia teraz: priorytet, potem termin, potem liczba odblokowanych zadań. */
function pickNext(tasks: TaskMap): NextChoice | null {
  const blocks = blocksMap(tasks);
  const ranked = Object.values(tasks)
    .filter((task) => isReady(task, tasks))
    .map((task) => ({ task, unblocks: unblocksCount(task.id, tasks, blocks) }))
    .sort(
      (left, right) =>
        PRIORITY_RANK[left.task.priority] - PRIORITY_RANK[right.task.priority] ||
        dueKey(left.task).localeCompare(dueKey(right.task)) ||
        right.unblocks - left.unblocks ||
        Number(left.task.id) - Number(right.task.id),
    );
  const best = ranked[0];
  if (best === undefined) return null;
  const parts = ["priorytet " + best.task.priority];
  if (best.task.due !== undefined) parts.push("termin " + best.task.due);
  if (best.unblocks > 0) parts.push("odblokowuje " + String(best.unblocks));
  parts.push("gotowych " + String(ranked.length));
  return { task: best.task, reason: parts.join(", ") };
}

/** To ścieżka krytyczna zależności: identyfikatory zadań w kolejności oraz suma szacowanego czasu w minutach. */
interface CriticalPath {
  ids: string[];
  minutes: number;
}

/** To najdłuższy łańcuch zależności otwartych zadań: najpierw według sumy `estimate_min`, potem długości. */
function criticalPath(tasks: TaskMap): CriticalPath {
  const memo: Record<string, CriticalPath> = {};
  const longest = (id: string): CriticalPath => {
    const known = memo[id];
    if (known !== undefined) return known;
    const task = tasks[id] as TaskRecord;
    let best: CriticalPath = { ids: [], minutes: 0 };
    for (const blocker of unresolved(task, tasks)) {
      const candidate = longest(blocker);
      if (candidate.minutes > best.minutes || (candidate.minutes === best.minutes && candidate.ids.length > best.ids.length)) best = candidate;
    }
    const path = { ids: [...best.ids, id], minutes: best.minutes + (task.estimate_min ?? 0) };
    memo[id] = path;
    return path;
  };
  let winner: CriticalPath = { ids: [], minutes: 0 };
  for (const id of sortIds(Object.keys(tasks))) {
    if (isResolved((tasks[id] as TaskRecord).status)) continue;
    const candidate = longest(id);
    if (candidate.minutes > winner.minutes || (candidate.minutes === winner.minutes && candidate.ids.length > winner.ids.length)) winner = candidate;
  }
  return winner;
}

/** Zadania w kolejności drzewa `parent_id` z głębokością; zadanie bez rodzica w wyniku jest korzeniem. */
function treeOrder(items: TaskRecord[]): Array<[number, TaskRecord]> {
  const present = new Set(items.map((task) => task.id));
  const children: Record<string, TaskRecord[]> = {};
  const roots: TaskRecord[] = [];
  for (const task of [...items].sort((left, right) => Number(left.id) - Number(right.id))) {
    if (task.parent_id !== undefined && present.has(task.parent_id)) (children[task.parent_id] ??= []).push(task);
    else roots.push(task);
  }
  const ordered: Array<[number, TaskRecord]> = [];
  const walk = (task: TaskRecord, depth: number): void => {
    ordered.push([depth, task]);
    for (const child of children[task.id] ?? []) walk(child, depth + 1);
  };
  for (const root of roots) walk(root, 0);
  return ordered;
}

export { blocksMap, unresolved, isReady, findCycle, unblocksCount, pickNext, criticalPath, treeOrder };
export type { NextChoice, CriticalPath };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
