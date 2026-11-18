// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł mutacji stanu zadań. Odpowiada za czyste operacje na wczytanym stanie: tworzenie
// wsadu z lokalnymi ref i deduplikacją, zmianę pól, tagów, metadanych i zależności, usuwanie
// zadania oraz kontrolę cykli; każdy błąd to ToolError z kodem pierwowzoru.

import { ToolError } from "../tool.ts";
import { OPEN, RESOLVED, cycleMessage, findCycle, iso } from "./graph.ts";
import { ASSIGNEE } from "./validation.ts";
import type { HistoryEntry, StoreState, TaskMap, TaskRecord, TaskStatus } from "./graph.ts";

// --- Typy wyników i limitów ---
/** Limity magazynu potrzebne mutacjom. */
interface MutationLimits {
  maxTasks: number;
  historyKeep: number;
  tagsMax: number;
  metadataMaxChars: number;
}

/** Wynik tworzenia wsadu: numery nowych zadań, duplikaty i mapa ref → numer. */
interface CreateResult {
  created: string[];
  duplicates: Array<{ id: string; ref?: string }>;
  refs: Record<string, string>;
}

/** Jedna pozycja raportu zmiany. */
interface UpdateItem {
  id: string;
  subject: string;
  rev: number;
  fields: string[];
  statusChange?: { from: string; to: string };
}

/** Wynik zmiany: raport zadań, usunięte i odblokowane. */
interface UpdateResult {
  updated: UpdateItem[];
  deleted: string[];
  unblocked: string[];
}

/** Znacznik zmiany stanu ustawiany przez mutację. */
interface ChangeFlag {
  changed: boolean;
}

// --- Pomocnicze: historia i kontrola grafu ---
/** Temat znormalizowany do porównania duplikatów: małe litery, zbite odstępy. */
function subjectKey(subject: string): string {
  return subject.toLowerCase().split(/\s+/).filter((part) => part.length > 0).join(" ");
}

/** Dopisuje wpis historii zadania, podnosi rewizję, oznacza zadanie do nadania `grev`. */
function logChange(task: TaskRecord, now: number, changes: Record<string, unknown>, comment: string, keep: number): void {
  task.rev += 1;
  task.updated_at = iso(now);
  task.grev = "pending";
  const entry: HistoryEntry = { rev: task.rev, ts: iso(now), changes };
  if (comment) entry.comment = comment;
  task.history = [...task.history, entry].slice(-keep);
}

/** Odrzuca cykl `blockedBy` i pętlę `parent_id`. */
function checkGraph(tasks: TaskMap): void {
  const deps: Record<string, string[]> = {};
  for (const [id, task] of Object.entries(tasks)) deps[id] = task.blockedBy;
  const cycle = findCycle(deps);
  if (cycle) throw new ToolError("invalid_argument", cycleMessage(cycle), "Remove one of the dependencies (removeBlockedBy) or change the order.");
  const parents: Record<string, string[]> = {};
  for (const [id, task] of Object.entries(tasks)) parents[id] = task.parent_id ? [task.parent_id] : [];
  const loop = findCycle(parents);
  if (loop) throw new ToolError("invalid_argument", "Field parent_id creates a loop of parent tasks: " + loop.join(" → ") + ".");
}

// --- Tworzenie ---
/**
 * Przydziela numery nowym zadaniom; przy `dedupe` temat równy otwartemu zadaniu daje duplikat.
 * Zwraca nowe zadania z numerami, duplikaty, mapę ref → numer i następny wolny numer.
 */
function assignIds(tasks: TaskMap, prepared: Record<string, unknown>[], dedupe: boolean, nextId: number): { fresh: Array<[Record<string, unknown>, string]>; duplicates: CreateResult["duplicates"]; mapping: Record<string, string>; nextId: number } {
  const seen = new Map<string, string>();
  for (const [id, task] of Object.entries(tasks)) if (OPEN.includes(task.status)) seen.set(subjectKey(task.subject), id);
  const fresh: Array<[Record<string, unknown>, string]> = [];
  const duplicates: CreateResult["duplicates"] = [];
  const mapping: Record<string, string> = {};
  let next = nextId;
  for (const spec of prepared) {
    const key = subjectKey(String(spec["subject"]));
    const ref = typeof spec["ref"] === "string" && spec["ref"] ? spec["ref"] : "";
    const existing = seen.get(key);
    if (dedupe && existing !== undefined) {
      duplicates.push(ref ? { id: existing, ref } : { id: existing });
      if (ref) mapping[ref] = existing;
      continue;
    }
    const id = String(next++);
    seen.set(key, id);
    fresh.push([spec, id]);
    if (ref) mapping[ref] = id;
  }
  return { fresh, duplicates, mapping, nextId: next };
}

/** Rozwiązuje identyfikatory (numery albo ref z wsadu) do numerów istniejących zadań. */
function resolveIds(items: string[], mapping: Record<string, string>, tasks: TaskMap, name: string): string[] {
  const resolved: string[] = [];
  const missing: string[] = [];
  for (const item of items) {
    const target = mapping[item] ?? item;
    if (!(target in tasks)) missing.push(item);
    else if (!resolved.includes(target)) resolved.push(target);
  }
  if (missing.length > 0) throw new ToolError("not_found", "Field " + name + " points to missing tasks: " + missing.join(", ") + ".", "Give numbers of existing tasks or a ref from the same batch.");
  return resolved;
}

/** Nowy rekord zadania z wartościami domyślnymi i wpisem `created`. */
function newRecord(spec: Record<string, unknown>, id: string, now: number): TaskRecord {
  const status = (spec["status"] as TaskStatus | undefined) ?? "pending";
  const record: TaskRecord = {
    id,
    subject: String(spec["subject"]),
    description: typeof spec["description"] === "string" ? spec["description"] : "",
    status,
    priority: (spec["priority"] as TaskRecord["priority"] | undefined) ?? "normal",
    tags: Array.isArray(spec["tags"]) ? (spec["tags"] as string[]) : [],
    blockedBy: [],
    created_at: iso(now),
    updated_at: iso(now),
    rev: 1,
    grev: "pending",
    history: [{ rev: 1, ts: iso(now), event: "created" }],
  };
  for (const key of ["activeForm", ASSIGNEE, "done_when", "due", "estimate_min", "progress"]) {
    const value = spec[key];
    if (value !== undefined && value !== null && value !== "") record[key] = value;
  }
  const metadata = spec["metadata"] as Record<string, unknown> | undefined;
  if (metadata && Object.keys(metadata).length > 0) record.metadata = metadata;
  if (RESOLVED.includes(status)) record.closed_at = iso(now);
  return record;
}

/** Zależności nowych zadań: `blockedBy`, `parent_id` i `blocks` odwrócone w `blockedBy` celów. */
function linkNew(tasks: TaskMap, fresh: Array<[Record<string, unknown>, string]>, mapping: Record<string, string>, now: number, keep: number): void {
  for (const [spec, id] of fresh) {
    const record = tasks[id]!;
    record.blockedBy = resolveIds((spec["blockedBy"] as string[] | undefined) ?? [], mapping, tasks, "blockedBy");
    if (spec["parent_id"]) record.parent_id = resolveIds([String(spec["parent_id"])], mapping, tasks, "parent_id")[0]!;
    for (const target of resolveIds((spec["blocks"] as string[] | undefined) ?? [], mapping, tasks, "blocks")) {
      const other = tasks[target]!;
      if (!other.blockedBy.includes(id)) {
        other.blockedBy.push(id);
        logChange(other, now, { blockedBy: ["+" + id] }, "", keep);
      }
    }
  }
}

/**
 * Tworzy zadania wsadu w stanie (wszystko albo nic): limit, numery, rekordy, zależności,
 * kontrola cykli. Ustawia znacznik zmiany tylko, gdy powstało nowe zadanie.
 */
function applyCreate(data: StoreState, prepared: Record<string, unknown>[], dedupe: boolean, now: number, limits: MutationLimits, flag: ChangeFlag): CreateResult {
  const tasks = data.tasks;
  const assigned = assignIds(tasks, prepared, dedupe, data.next_id);
  if (Object.keys(tasks).length + assigned.fresh.length > limits.maxTasks)
    throw new ToolError("limit", "The session already has " + Object.keys(tasks).length + " tasks and the limit is " + limits.maxTasks + " (DANACO_TOOLS_TASKS_MAX).", "Remove unneeded tasks (status deleted) or raise the limit.");
  if (assigned.fresh.length === 0) return { created: [], duplicates: assigned.duplicates, refs: assigned.mapping };
  for (const [spec, id] of assigned.fresh) tasks[id] = newRecord(spec, id, now);
  linkNew(tasks, assigned.fresh, assigned.mapping, now, limits.historyKeep);
  data.next_id = assigned.nextId;
  checkGraph(tasks);
  flag.changed = true;
  return { created: assigned.fresh.map(([, id]) => id), duplicates: assigned.duplicates, refs: assigned.mapping };
}

// --- Zmiana ---
/** Wszystkie zadania muszą istnieć, a rewizja pierwszego zgadzać się z `expectRev`. */
function checkTargets(tasks: TaskMap, ids: string[], expectRev: number | null): void {
  const missing = ids.filter((id) => !(id in tasks));
  if (missing.length > 0) throw new ToolError("not_found", "No such tasks: " + missing.join(", ") + ".", "List tasks with TaskList.");
  const first = tasks[ids[0]!]!;
  if (expectRev !== null && first.rev !== expectRev) throw new ToolError("stale", "Task " + first.id + " has revision " + first.rev + ", expected " + expectRev + ".", "Read the task again (TaskGet) and repeat the change.");
}

/** Pola skalarne: różnica trafia do diff, pusta wartość usuwa pole. */
function applyScalars(task: TaskRecord, changes: Record<string, unknown>, diff: Record<string, unknown[]>): void {
  for (const key of ["subject", "description", "activeForm", "status", "priority", ASSIGNEE, "done_when", "due", "estimate_min", "done_summary", "progress"]) {
    if (!(key in changes)) continue;
    const next = changes[key];
    const numeric = key === "estimate_min" || key === "progress";
    const old = task[key] ?? (numeric ? null : "");
    const emptyNext = next === "" || next === null || next === undefined;
    const emptyOld = old === "" || old === null;
    if (next !== old && !(emptyNext && emptyOld)) {
      diff[key] = [old, next];
      if (emptyNext) delete task[key];
      else task[key] = next;
    }
  }
}

/** Tagi: `tags` zastępuje, `remove_tags` usuwa, `add_tags` dopisuje; limit po scaleniu. */
function applyTags(task: TaskRecord, changes: Record<string, unknown>, diff: Record<string, unknown[]>, tagsMax: number): void {
  let tags = "tags" in changes ? [...(changes["tags"] as string[])] : [...task.tags];
  const removed = (changes["remove_tags"] as string[] | undefined) ?? [];
  tags = tags.filter((tag) => !removed.includes(tag));
  for (const tag of (changes["add_tags"] as string[] | undefined) ?? []) if (!tags.includes(tag)) tags.push(tag);
  if (tags.length > tagsMax) throw new ToolError("invalid_argument", "A task may have at most " + tagsMax + " tags.");
  if (JSON.stringify(tags) !== JSON.stringify(task.tags)) {
    diff["tags"] = [task.tags, tags];
    task.tags = tags;
  }
}

/** Metadane scalane z istniejącymi; `null` usuwa klucz; pusty wynik usuwa pole. */
function applyMetadata(task: TaskRecord, changes: Record<string, unknown>, diff: Record<string, unknown[]>, maxChars: number): void {
  if (!("metadata" in changes)) return;
  const merged: Record<string, unknown> = { ...(task.metadata ?? {}) };
  const incoming = changes["metadata"] as Record<string, unknown>;
  for (const [key, value] of Object.entries(incoming)) {
    if (value === null) delete merged[key];
    else merged[key] = value;
  }
  if (JSON.stringify(merged).length > maxChars) throw new ToolError("invalid_argument", "Field metadata may have at most " + maxChars + " characters after serialization.");
  if (JSON.stringify(merged) !== JSON.stringify(task.metadata ?? {})) {
    diff["metadata"] = Object.keys(incoming).sort();
    if (Object.keys(merged).length > 0) task.metadata = merged;
    else delete task.metadata;
  }
}

/**
 * Pola `add*` muszą wskazywać istniejące zadania; usunięcie nieistniejącego powiązania jest
 * dozwolone.
 */
function checkKnown(tasks: TaskMap, changes: Record<string, unknown>): void {
  for (const key of ["addBlockedBy", "addBlocks"]) {
    const unknown = ((changes[key] as string[] | undefined) ?? []).filter((id) => !(id in tasks));
    if (unknown.length > 0) throw new ToolError("not_found", "Field " + key + " points to missing tasks: " + unknown.join(", ") + ".");
  }
}

/** Lista blokad po `addBlockedBy` i `removeBlockedBy`; zadanie nie może czekać na siebie. */
function applyBlockedBy(task: TaskRecord, changes: Record<string, unknown>, diff: Record<string, unknown[]>): void {
  const before = [...task.blockedBy];
  const removed = (changes["removeBlockedBy"] as string[] | undefined) ?? [];
  const blocked = before.filter((id) => !removed.includes(id));
  for (const id of (changes["addBlockedBy"] as string[] | undefined) ?? []) if (!blocked.includes(id)) blocked.push(id);
  if (blocked.includes(task.id)) throw new ToolError("invalid_argument", "Task " + task.id + " cannot wait for itself.");
  if (JSON.stringify(blocked) !== JSON.stringify(before)) {
    task.blockedBy = blocked;
    diff["blockedBy"] = [...blocked.filter((id) => !before.includes(id)).map((id) => "+" + id), ...before.filter((id) => !blocked.includes(id)).map((id) => "-" + id)];
  }
}

/**
 * `addBlocks` i `removeBlocks`: zmiana `blockedBy` zadań docelowych z wpisem historii po obu
 * stronach.
 */
function applyBlocks(tasks: TaskMap, task: TaskRecord, changes: Record<string, unknown>, diff: Record<string, unknown[]>, now: number, keep: number): void {
  const adding = (changes["addBlocks"] as string[] | undefined) ?? [];
  const removing = (changes["removeBlocks"] as string[] | undefined) ?? [];
  for (const otherId of [...adding, ...removing]) {
    const other = tasks[otherId];
    if (other === undefined) continue;
    if (otherId === task.id) throw new ToolError("invalid_argument", "Task " + task.id + " cannot block itself.");
    const add = adding.includes(otherId);
    if (add && !other.blockedBy.includes(task.id)) {
      other.blockedBy.push(task.id);
      logChange(other, now, { blockedBy: ["+" + task.id] }, "", keep);
      (diff["blocks"] ??= []).push("+" + otherId);
    } else if (!add && other.blockedBy.includes(task.id)) {
      other.blockedBy = other.blockedBy.filter((id) => id !== task.id);
      logChange(other, now, { blockedBy: ["-" + task.id] }, "", keep);
      (diff["blocks"] ??= []).push("-" + otherId);
    }
  }
}

/** Zadanie nadrzędne: nieistniejące jest błędem, puste usuwa, zmiana trafia do diff. */
function applyParent(tasks: TaskMap, task: TaskRecord, changes: Record<string, unknown>, diff: Record<string, unknown[]>): void {
  if (!("parent_id" in changes)) return;
  const parent = String(changes["parent_id"] ?? "");
  if (parent && !(parent in tasks)) throw new ToolError("not_found", "Field parent_id points to a missing task " + parent + ".");
  if (parent !== (task.parent_id ?? "")) {
    diff["parent_id"] = [task.parent_id ?? "", parent];
    if (parent) task.parent_id = parent;
    else delete task.parent_id;
  }
}

/** Stosuje wszystkie zmiany do jednego zadania; zwraca posortowane pola i zmianę statusu. */
function applyOne(tasks: TaskMap, task: TaskRecord, changes: Record<string, unknown>, now: number, comment: string, limits: MutationLimits): { fields: string[]; statusChange?: UpdateItem["statusChange"] } {
  const diff: Record<string, unknown[]> = {};
  applyScalars(task, changes, diff);
  applyTags(task, changes, diff, limits.tagsMax);
  applyMetadata(task, changes, diff, limits.metadataMaxChars);
  checkKnown(tasks, changes);
  applyBlockedBy(task, changes, diff);
  applyBlocks(tasks, task, changes, diff, now, limits.historyKeep);
  applyParent(tasks, task, changes, diff);
  let statusChange: UpdateItem["statusChange"];
  const status = diff["status"];
  if (status) {
    statusChange = { from: String(status[0]), to: String(status[1]) };
    if (RESOLVED.includes(status[1] as TaskStatus)) task.closed_at = iso(now);
    else delete task.closed_at;
  }
  if (Object.keys(diff).length > 0 || comment) logChange(task, now, diff, comment, limits.historyKeep);
  return statusChange ? { fields: Object.keys(diff).sort(), statusChange } : { fields: Object.keys(diff).sort() };
}

/** Usuwa zadanie i zdejmuje je z `blockedBy` oraz `parent_id` pozostałych z wpisem historii. */
function deleteTask(tasks: TaskMap, id: string, now: number, keep: number): void {
  delete tasks[id];
  for (const task of Object.values(tasks)) {
    if (task.blockedBy.includes(id)) {
      task.blockedBy = task.blockedBy.filter((b) => b !== id);
      logChange(task, now, { blockedBy: ["-" + id] }, "task " + id + " deleted", keep);
    }
    if (task.parent_id === id) {
      delete task.parent_id;
      logChange(task, now, { parent_id: [id, ""] }, "task " + id + " deleted", keep);
    }
  }
}

/** Zadania pending/blocked czekające na zadania zakończone w tej zmianie, bez otwartych blokad. */
function unblocked(tasks: TaskMap, waitingOn: Record<string, Set<string>>, newly: Set<string>): string[] {
  return Object.entries(tasks)
    .filter(([id, task]) => (task.status === "pending" || task.status === "blocked") && [...(waitingOn[id] ?? [])].some((b) => newly.has(b)) && task.blockedBy.every((b) => RESOLVED.includes(tasks[b]?.status ?? "completed")))
    .map(([id]) => id)
    .sort((a, b) => Number(a) - Number(b));
}

/**
 * Zmienia jedno albo wiele zadań na stanie; `status: deleted` usuwa zadanie. Ustawia znacznik
 * zmiany, gdy coś usunięto, zmieniono pola albo zmieniono zadania powiązane.
 */
function applyUpdate(data: StoreState, ids: string[], changes: Record<string, unknown>, expectRev: number | null, now: number, limits: MutationLimits, flag: ChangeFlag): UpdateResult {
  const tasks = data.tasks;
  checkTargets(tasks, ids, expectRev);
  const resolvedBefore = new Set(Object.values(tasks).filter((t) => RESOLVED.includes(t.status)).map((t) => t.id));
  const waitingOn: Record<string, Set<string>> = {};
  for (const [id, task] of Object.entries(tasks)) waitingOn[id] = new Set(task.blockedBy);
  const report: UpdateItem[] = [];
  const deleted: string[] = [];
  const comment = typeof changes["comment"] === "string" ? changes["comment"] : "";
  for (const id of [...new Set(ids)]) {
    if (changes["status"] === "deleted") {
      deleteTask(tasks, id, now, limits.historyKeep);
      deleted.push(id);
      continue;
    }
    const task = tasks[id]!;
    const outcome = applyOne(tasks, task, changes, now, comment, limits);
    const item: UpdateItem = { id, subject: task.subject, rev: task.rev, fields: outcome.fields };
    if (outcome.statusChange) item.statusChange = outcome.statusChange;
    report.push(item);
  }
  checkGraph(tasks);
  const newly = new Set([...Object.values(tasks).filter((t) => RESOLVED.includes(t.status)).map((t) => t.id), ...deleted].filter((id) => !resolvedBefore.has(id)));
  const freed = unblocked(tasks, waitingOn, newly);
  if (deleted.length > 0 || report.some((r) => r.fields.length > 0) || Object.values(tasks).some((t) => t.grev === "pending")) flag.changed = true;
  return { updated: report, deleted, unblocked: freed };
}

export { applyCreate, applyUpdate, subjectKey, logChange, checkGraph };
export type { MutationLimits, CreateResult, UpdateItem, UpdateResult, ChangeFlag };
