// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/tasks/mutations.ts
// Responsibility:   moduł wykonuje atomowe tworzenie, zmianę i usunięcie zadań, utrzymuje zależności w obu kierunkach, prowadzi historię ograniczoną do zadanej długości oraz wyznacza skutki usunięcia dla zadań powiązanych.
// Dependencies:     moduł korzysta z warstwy narzędzi natywnych oraz modułów graph, model i store.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { ToolError } from "../core/index.ts";
import { findCycle, unresolved } from "./graph.ts";
import { hashed, isResolved, sortIds } from "./model.ts";
import type { Budget, DoneWhen, Priority, Status, StoreState, TaskMap, TaskRecord, TrashEntry } from "./model.ts";
import { requireTasks } from "./store.ts";

/** Pola zadania po normalizacji; pusty napis albo pusta lista usuwa pole opcjonalne. */
interface TaskFields {
  subject?: string;
  description?: string;
  activeForm?: string;
  status?: Status;
  priority?: Priority;
  assignee?: string;
  metadata?: Record<string, unknown>;
  tags?: string[];
  done_when?: DoneWhen;
  due?: string;
  estimate_min?: number;
  parent_id?: string;
  progress?: number;
  write_scope?: string[];
  budget?: Budget;
  work_ids?: string[];
}

/** To specyfikacja zadania tworzonego wsadem: temat, opcjonalne odwołanie do elementu wsadu oraz listy zadań blokujących i blokowanych. */
interface CreateSpec extends TaskFields {
  subject: string;
  ref?: string;
  blockedBy: string[];
  blocks: string[];
}

/** To pola zmieniane w zadaniu: dodawane i usuwane znaczniki oraz zależności, komentarz i podsumowanie ukończenia. */
interface UpdateFields extends TaskFields {
  add_tags?: string[];
  remove_tags?: string[];
  addBlockedBy?: string[];
  removeBlockedBy?: string[];
  addBlocks?: string[];
  removeBlocks?: string[];
  comment?: string;
  done_summary?: string;
}

/** To pojedyncza zmiana: identyfikatory zadań, zmieniane pola i opcjonalnie oczekiwana rewizja magazynu. */
interface UpdateChange {
  ids: string[];
  fields: UpdateFields;
  expect_rev?: number;
}

/** To limity stosowane przy zmianach: największa liczba zadań i liczba zachowywanych wpisów historii. */
interface MutationLimits {
  max: number;
  historyKeep: number;
}

/** Opis utworzonego zadania: identyfikator, status, odwołanie we wsadzie i znacznik, czy zadanie już istniało. */
interface CreatedItem {
  id: string;
  status: Status;
  ref?: string;
  existing: boolean;
}

/** To opis zmienionego zadania: identyfikator, zmienione pola, status przed zmianą i po niej oraz znacznik dodanego komentarza. */
interface UpdatedItem {
  id: string;
  fields: string[];
  from?: Status;
  to?: Status;
  commented?: boolean;
}

/** To wynik zmiany zadań: zmienione zadania oraz zadania odblokowane w jej następstwie. */
interface UpdateOutcome {
  updated: UpdatedItem[];
  unblocked: string[];
}

/** To skutki usunięcia zadań dla pozostałych zadań listy. */
interface DeleteImpact {
  ids: string[];
  dependents: string[];
  children: string[];
  mentions: string[];
  revs: Record<string, number>;
}

type Diff = Record<string, [unknown, unknown]>;

const REMOVABLE = ["activeForm", "assignee", "done_when", "due", "done_summary", "estimate_min", "progress", "write_scope", "budget", "work_ids"] as const;
const SCALARS = ["subject", "description", "status", "priority", ...REMOVABLE] as const;
const SINGLE_ONLY = ["subject", "description"] as const;

function isEmpty(value: unknown): boolean {
  return value === "" || value === null || (Array.isArray(value) && value.length === 0);
}

function sameValue(left: unknown, right: unknown): boolean {
  return JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
}

/** Ustawia albo usuwa pole zadania i odnotowuje różnicę. */
function setField(task: TaskRecord, key: string, value: unknown, diff: Diff): void {
  const bag = task as unknown as Record<string, unknown>;
  const removable = (REMOVABLE as readonly string[]).includes(key);
  const next = removable && isEmpty(value) ? undefined : value;
  if (sameValue(bag[key], next)) return;
  diff[key] = [bag[key] ?? null, next ?? null];
  if (next === undefined) delete bag[key];
  else bag[key] = next;
}

/** Zamyka zmianę zadania: rewizje, czas i wpis historii ograniczonej do `historyKeep` pozycji. */
function logChange(state: StoreState, task: TaskRecord, now: number, diff: Diff, comment: string, limits: MutationLimits): void {
  task.rev += 1;
  task.grev = state.rev;
  task.updated = now;
  const entry = { rev: task.rev, at: now, changes: diff, ...(comment === "" ? {} : { comment }) };
  task.history.push(entry);
  if (task.history.length > limits.historyKeep) task.history.splice(0, task.history.length - limits.historyKeep);
}

function cycleError(cycle: string[]): ToolError {
  return new ToolError("cycle", "Zależność tworzy cykl: " + cycle.map((id) => "#" + id).join(" → ") + ".", "Usuń jedną z zależności cyklu.");
}

function checkGraph(tasks: TaskMap): void {
  const cycle = findCycle(tasks);
  if (cycle !== null) throw cycleError(cycle);
}

function addUnique(list: string[], id: string): boolean {
  if (list.includes(id)) return false;
  list.push(id);
  return true;
}

function sameSubject(left: string, right: string): boolean {
  return left.trim().toLowerCase() === right.trim().toLowerCase();
}

/** Przydziela numery nowym zadaniom; przy `dedupe` wskazuje otwarte zadanie o tym samym temacie. */
function assignIds(state: StoreState, specs: CreateSpec[], dedupe: boolean): CreatedItem[] {
  const items: CreatedItem[] = [];
  const refs = new Set<string>();
  const fresh: Array<[string, string]> = [];
  for (const spec of specs) {
    if (spec.ref !== undefined) {
      if (refs.has(spec.ref)) throw new ToolError("invalid_argument", "Nazwa ref " + spec.ref + " powtarza się we wsadzie.");
      refs.add(spec.ref);
    }
    const known = dedupe
      ? (Object.values(state.tasks).find((task) => !isResolved(task.status) && sameSubject(task.subject, spec.subject))?.id ??
        fresh.find(([subject]) => sameSubject(subject, spec.subject))?.[1])
      : undefined;
    const id = known ?? String(state.next);
    if (known === undefined) {
      state.next += 1;
      fresh.push([spec.subject, id]);
    }
    const status = known === undefined ? (spec.status ?? "pending") : (state.tasks[known]?.status ?? items.find((item) => item.id === known)?.status ?? "pending");
    items.push({ id, status, existing: known !== undefined, ...(spec.ref === undefined ? {} : { ref: spec.ref }) });
  }
  return items;
}

/** Zamienia nazwy `ref` z wsadu i numery na numery istniejących albo tworzonych zadań. */
function resolveLinks(values: readonly string[], field: string, mapping: Record<string, string>, known: Set<string>): string[] {
  const resolved: string[] = [];
  for (const value of values) {
    const id = mapping[value] ?? value;
    if (!known.has(id)) throw new ToolError("not_found", "Pole " + field + " wskazuje nieistniejące zadanie albo ref: " + value + ".");
    addUnique(resolved, id);
  }
  return resolved;
}

function newRecord(spec: CreateSpec, id: string, state: StoreState, now: number): TaskRecord {
  const status = spec.status ?? "pending";
  const task: TaskRecord = {
    id,
    subject: spec.subject,
    description: spec.description ?? "",
    status,
    priority: spec.priority ?? "normal",
    tags: spec.tags ?? [],
    blockedBy: [],
    created: now,
    updated: now,
    rev: 1,
    grev: state.rev,
    history: [],
  };
  const diff: Diff = {};
  for (const key of REMOVABLE) if (key !== "done_summary" && spec[key] !== undefined) setField(task, key, spec[key], diff);
  if (spec.metadata !== undefined && Object.keys(spec.metadata).length > 0) task.metadata = spec.metadata;
  if (isResolved(status)) task.closed_at = now;
  return task;
}

/** Tworzy wsad zadań atomowo: numery, powiązania przez `ref`, zależności odwrotne i kontrola cyklu. */
function applyCreate(state: StoreState, specs: CreateSpec[], dedupe: boolean, limits: MutationLimits, now: number): CreatedItem[] {
  const items = assignIds(state, specs, dedupe);
  const mapping: Record<string, string> = {};
  items.forEach((item) => {
    if (item.ref !== undefined) mapping[item.ref] = item.id;
  });
  const known = new Set([...Object.keys(state.tasks), ...items.map((item) => item.id)]);
  const created: Array<[TaskRecord, CreateSpec]> = [];
  items.forEach((item, index) => {
    if (item.existing) return;
    const spec = specs[index] as CreateSpec;
    const task = newRecord(spec, item.id, state, now);
    state.tasks[item.id] = task;
    created.push([task, spec]);
  });
  for (const [task, spec] of created) {
    task.blockedBy = resolveLinks(spec.blockedBy, "blockedBy", mapping, known).filter((id) => id !== task.id);
    if (spec.parent_id !== undefined && spec.parent_id !== "") task.parent_id = resolveLinks([spec.parent_id], "parent_id", mapping, known)[0] as string;
    for (const waiting of resolveLinks(spec.blocks, "blocks", mapping, known)) {
      const other = state.tasks[waiting] as TaskRecord;
      if (waiting === task.id || !addUnique(other.blockedBy, task.id)) continue;
      if (!created.some(([fresh]) => fresh === other)) logChange(state, other, now, { blockedBy: [null, "+" + task.id] }, "", limits);
    }
  }
  checkGraph(state.tasks);
  const total = Object.keys(state.tasks).length;
  if (total > limits.max) throw new ToolError("limit", "Lista przekroczyłaby limit " + String(limits.max) + " zadań.", "Usuń zamknięte zadania albo podnieś DANACO_TOOLS_TASKS_MAX.");
  return items;
}

function applyTags(task: TaskRecord, fields: UpdateFields, diff: Diff): void {
  let tags = fields.tags ?? task.tags;
  for (const tag of fields.add_tags ?? []) if (!tags.includes(tag)) tags = [...tags, tag];
  const removed = fields.remove_tags ?? [];
  if (removed.length > 0) tags = tags.filter((tag) => !removed.includes(tag));
  if (tags.length > 20) throw new ToolError("invalid_argument", "Zadanie może mieć najwyżej 20 tagów.");
  if (!sameValue(task.tags, tags)) {
    diff["tags"] = [task.tags, tags];
    task.tags = tags;
  }
}

/** Scala `metadata` klucz po kluczu; wartość `null` usuwa klucz. */
function applyMetadata(task: TaskRecord, patch: Record<string, unknown> | undefined, diff: Diff): void {
  if (patch === undefined) return;
  const merged: Record<string, unknown> = { ...(task.metadata ?? {}) };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete merged[key];
    else merged[key] = value;
  }
  if (sameValue(task.metadata ?? {}, merged)) return;
  diff["metadata"] = [Object.keys(task.metadata ?? {}), Object.keys(merged)];
  if (Object.keys(merged).length === 0) delete task.metadata;
  else task.metadata = merged;
}

function applyParent(state: StoreState, task: TaskRecord, parent: string | undefined, diff: Diff): void {
  if (parent === undefined) return;
  if (parent === task.id) throw new ToolError("invalid_argument", "Zadanie #" + task.id + " nie może być własnym zadaniem nadrzędnym.");
  if (parent !== "") requireTasks(state, [parent]);
  setField(task, "parent_id", parent === "" ? undefined : parent, diff);
}

/** Dodaje albo zdejmuje to zadanie w `blockedBy` zadań czekających; zwraca zapis zmian (`+3`, `-4`). */
function applyBlocks(state: StoreState, task: TaskRecord, fields: UpdateFields, now: number, limits: MutationLimits): string[] {
  const touched: string[] = [];
  for (const id of fields.addBlocks ?? []) {
    const other = state.tasks[id] as TaskRecord;
    if (!addUnique(other.blockedBy, task.id)) continue;
    touched.push("+" + id);
    logChange(state, other, now, { blockedBy: [null, "+" + task.id] }, "", limits);
  }
  for (const id of fields.removeBlocks ?? []) {
    const other = state.tasks[id];
    if (other === undefined || !other.blockedBy.includes(task.id)) continue;
    other.blockedBy = other.blockedBy.filter((blocker) => blocker !== task.id);
    touched.push("-" + id);
    logChange(state, other, now, { blockedBy: ["-" + task.id, null] }, "", limits);
  }
  return touched;
}

/** Zmienia zależności zadania w obu kierunkach; zmiany w cudzych zadaniach trafiają do ich historii. */
function applyDependencies(state: StoreState, task: TaskRecord, fields: UpdateFields, diff: Diff, now: number, limits: MutationLimits): void {
  const before = [...task.blockedBy];
  const added = fields.addBlockedBy ?? [];
  const linked = [...added, ...(fields.addBlocks ?? [])];
  requireTasks(state, linked);
  if (linked.includes(task.id)) throw new ToolError("invalid_argument", "Zadanie #" + task.id + " nie może zależeć od siebie.");
  for (const id of added) addUnique(task.blockedBy, id);
  const dropped = fields.removeBlockedBy ?? [];
  if (dropped.length > 0) task.blockedBy = task.blockedBy.filter((id) => !dropped.includes(id));
  if (!sameValue(before, task.blockedBy)) diff["blockedBy"] = [before, [...task.blockedBy]];
  const touched = applyBlocks(state, task, fields, now, limits);
  if (touched.length > 0) diff["blocks"] = [null, touched.join(" ")];
}

function applyFields(state: StoreState, task: TaskRecord, fields: UpdateFields, now: number, limits: MutationLimits): UpdatedItem {
  const diff: Diff = {};
  const bag = fields as Record<string, unknown>;
  for (const key of SCALARS) if (bag[key] !== undefined) setField(task, key, bag[key], diff);
  applyTags(task, fields, diff);
  applyMetadata(task, fields.metadata, diff);
  applyParent(state, task, fields.parent_id, diff);
  applyDependencies(state, task, fields, diff, now, limits);
  const item: UpdatedItem = { id: task.id, fields: Object.keys(diff).sort() };
  const change = diff["status"];
  if (change !== undefined) {
    item.from = change[0] as Status;
    item.to = change[1] as Status;
    if (isResolved(item.to)) task.closed_at = now;
    else delete task.closed_at;
  }
  const comment = fields.comment ?? "";
  if (comment !== "") item.commented = true;
  if (item.fields.length > 0 || comment !== "") logChange(state, task, now, diff, comment, limits);
  return item;
}

function checkTargets(state: StoreState, change: UpdateChange): void {
  requireTasks(state, change.ids);
  if (change.ids.length <= 1) {
    const task = state.tasks[change.ids[0] ?? ""];
    if (change.expect_rev !== undefined && task !== undefined && task.rev !== change.expect_rev)
      throw new ToolError("conflict", "Zadanie #" + task.id + " ma rewizję " + String(task.rev) + ", oczekiwano " + String(change.expect_rev) + ".", "Odczytaj zadanie ponownie (TaskGet).");
    return;
  }
  const single = SINGLE_ONLY.filter((key) => change.fields[key] !== undefined);
  if (single.length > 0 || change.expect_rev !== undefined)
    throw new ToolError("invalid_argument", "Pola subject, description i expect_rev dotyczą jednego zadania.", "Zmiany różnych zadań podaj w updates.");
}

/** Zadania `pending` i `blocked`, które czekały na zadania zamknięte w tej zmianie i nie mają już blokad. */
function newlyUnblocked(tasks: TaskMap, waitingOn: Record<string, string[]>, closed: Set<string>): string[] {
  return sortIds(
    Object.values(tasks)
      .filter((task) => (task.status === "pending" || task.status === "blocked") && (waitingOn[task.id] ?? []).some((id) => closed.has(id)) && unresolved(task, tasks).length === 0)
      .map((task) => task.id),
  );
}

function resolvedIds(tasks: TaskMap): Set<string> {
  return new Set(Object.values(tasks).filter((task) => isResolved(task.status)).map((task) => task.id));
}

function waitingSnapshot(tasks: TaskMap): Record<string, string[]> {
  return Object.fromEntries(Object.values(tasks).map((task) => [task.id, [...task.blockedBy]]));
}

/** Wykonuje wsad zmian jako jedną transakcję: błąd dowolnej zmiany nie zapisuje żadnej. */
function applyUpdate(state: StoreState, changes: UpdateChange[], limits: MutationLimits, now: number): UpdateOutcome {
  const resolvedBefore = resolvedIds(state.tasks);
  const waitingOn = waitingSnapshot(state.tasks);
  const updated: UpdatedItem[] = [];
  for (const change of changes) {
    checkTargets(state, change);
    for (const id of change.ids) updated.push(applyFields(state, state.tasks[id] as TaskRecord, change.fields, now, limits));
  }
  checkGraph(state.tasks);
  const closed = new Set([...resolvedIds(state.tasks)].filter((id) => !resolvedBefore.has(id)));
  return { updated, unblocked: newlyUnblocked(state.tasks, waitingOn, closed) };
}

function mentionsTask(task: TaskRecord, ids: readonly string[]): boolean {
  const text = task.subject + "\n" + task.description + "\n" + (typeof task.done_when === "string" ? task.done_when : "");
  return ids.some((id) => new RegExp("#" + id + "(?![0-9])").test(text));
}

/** Wyznacza zadania spoza celu, które usunięcie zmieni albo pozostawi z odwołaniem do usuniętego numeru. */
function deleteImpact(state: StoreState, ids: readonly string[]): DeleteImpact {
  const targets = requireTasks(state, ids);
  const chosen = new Set(ids);
  const others = Object.values(state.tasks).filter((task) => !chosen.has(task.id));
  const dependents = others.filter((task) => task.blockedBy.some((id) => chosen.has(id))).map((task) => task.id);
  const children = others.filter((task) => task.parent_id !== undefined && chosen.has(task.parent_id)).map((task) => task.id);
  const mentions = others.filter((task) => mentionsTask(task, ids)).map((task) => task.id);
  const revs: Record<string, number> = {};
  for (const task of targets) revs[task.id] = task.rev;
  for (const id of [...dependents, ...children]) revs[id] = (state.tasks[id] as TaskRecord).rev;
  return { ids: [...ids], dependents: sortIds(dependents), children: sortIds(children), mentions: sortIds(mentions), revs };
}

/** Przenosi zadania do kosza sesji i zdejmuje je z zależności; zwraca zadania odblokowane. */
function applyDelete(state: StoreState, ids: readonly string[], plan: string, limits: MutationLimits, now: number): string[] {
  requireTasks(state, ids);
  const waitingOn = waitingSnapshot(state.tasks);
  for (const id of ids) {
    const entry: TrashEntry = { task: state.tasks[id] as TaskRecord, deletedAt: now, dependents: [], children: [], plan };
    delete state.tasks[id];
    for (const other of Object.values(state.tasks)) {
      if (other.blockedBy.includes(id)) {
        other.blockedBy = other.blockedBy.filter((blocker) => blocker !== id);
        entry.dependents.push(other.id);
        logChange(state, other, now, { blockedBy: ["-" + id, null] }, "usunięto zadanie #" + id, limits);
      }
      if (other.parent_id === id) {
        delete other.parent_id;
        entry.children.push(other.id);
        logChange(state, other, now, { parent_id: [id, null] }, "usunięto zadanie #" + id, limits);
      }
    }
    state.trash.push(entry);
  }
  return newlyUnblocked(state.tasks, waitingOn, new Set(ids));
}

function restoreOne(state: StoreState, id: string, now: number, limits: MutationLimits): void {
  const index = state.trash.findLastIndex((entry) => entry.task.id === id);
  const entry = state.trash[index];
  if (entry === undefined) throw new ToolError("not_found", "Brak zadania #" + id + " w koszu sesji.", "Kosz pokazuje TaskList view=trash.");
  state.trash.splice(index, 1);
  const task = entry.task;
  state.tasks[id] = task;
  for (const dependent of entry.dependents) {
    const other = state.tasks[dependent];
    if (other !== undefined && addUnique(other.blockedBy, id)) logChange(state, other, now, { blockedBy: [null, "+" + id] }, "przywrócono zadanie #" + id, limits);
  }
  for (const child of entry.children) {
    const other = state.tasks[child];
    if (other === undefined || other.parent_id !== undefined) continue;
    other.parent_id = id;
    logChange(state, other, now, { parent_id: [null, id] }, "przywrócono zadanie #" + id, limits);
  }
  logChange(state, task, now, {}, "przywrócono z kosza", limits);
}

/** Przywraca zadania z kosza sesji razem z powiązaniami zdjętymi przy usunięciu. */
function applyRestore(state: StoreState, ids: readonly string[], limits: MutationLimits, now: number): string[] {
  for (const id of ids) restoreOne(state, id, now, limits);
  checkGraph(state.tasks);
  return [...ids];
}

/** To opis skutków usunięcia w jednym wierszu albo pusty napis. */
function impactLine(impact: DeleteImpact): string {
  const parts: string[] = [];
  if (impact.dependents.length > 0) parts.push("tracą zależność: " + hashed(impact.dependents));
  if (impact.children.length > 0) parts.push("tracą zadanie nadrzędne: " + hashed(impact.children));
  return parts.join("; ");
}

export { applyCreate, applyUpdate, deleteImpact, applyDelete, applyRestore, impactLine };
export type { TaskFields, CreateSpec, UpdateFields, UpdateChange, MutationLimits, CreatedItem, UpdatedItem, UpdateOutcome, DeleteImpact };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
