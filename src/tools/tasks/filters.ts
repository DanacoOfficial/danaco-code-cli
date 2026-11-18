// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł filtrów i danych widoków. Odpowiada za czas terminów, filtrowanie, sortowanie,
// grupowanie, liczniki summary, kolejność drzewa, grupy osi czasu i statystyki postępu.

import { OPEN, PRIORITY_RANK, RESOLVED, STATUSES, isReady } from "./graph.ts";
import type { TaskMap, TaskView } from "./graph.ts";
import { ASSIGNEE } from "./validation.ts";

// --- Stałe widoków ---
/** Widoki listy zadań. */
const VIEWS = ["list", "summary", "board", "tree", "timeline"] as const;
/** Klucze sortowania. */
const SORTS = ["priority", "updated", "created", "id"] as const;
/** Klucze grupowania widoku list. */
const GROUPS = ["status", ASSIGNEE, "tag", "priority"] as const;
/** Kolejność statusów na tablicy. */
const BOARD_ORDER = ["in_progress", "pending", "blocked", "completed", "cancelled"] as const;
/** Pola zadania w danych listy (bez opisu i historii). */
const LIST_FIELDS = ["id", "subject", "status", "priority", ASSIGNEE, "tags", "blockedBy", "blocks", "parent_id", "due", "activeForm", "done_when", "estimate_min", "updated_at", "progress"] as const;
/** Grupy osi czasu w kolejności wypisywania. */
const TIMELINE_GROUPS = ["overdue", "today", "this week", "later", "no due"] as const;
/** Liczba sekund doby. */
const DAY_SECONDS = 86400;

/** Nazwa widoku. */
type ViewName = (typeof VIEWS)[number];
/** Nazwa klucza sortowania. */
type SortName = (typeof SORTS)[number];

// --- Czas ---
/**
 * Czas UTC z `RRRR-MM-DD[THH:MM[:SS]][Z]` jako sekundy epoki; `null` dla pustego albo
 * niepoprawnego tekstu (także daty o polach poza zakresem).
 */
function parseTime(text: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?Z?$/.exec(text ?? "");
  if (!match) return null;
  const [year, month, day, hour, minute, second] = match.slice(1).map((part) => (part ? Number(part) : 0)) as number[];
  if (month! < 1 || month! > 12 || day! < 1 || day! > 31 || hour! > 23 || minute! > 59 || second! > 59) return null;
  const moment = Date.UTC(year!, month! - 1, day!, hour!, minute!, second!);
  if (new Date(moment).getUTCDate() !== day) return null;
  return moment / 1000;
}

/** Blokady zadania, które nie są jeszcze zakończone ani anulowane. */
function unresolved(task: TaskView, byId: TaskMap): string[] {
  return task.blockedBy.filter((b) => !RESOLVED.includes(byId[b]?.status ?? "completed"));
}

// --- Filtrowanie ---
/** Warunki filtrowania listy; brak warunku oznacza brak ograniczenia. */
interface TaskFilter {
  status?: string;
  assignee?: string;
  tag?: string;
  ready?: boolean;
  search?: string;
  overdue?: boolean;
  includeDone?: boolean;
  doneDays?: number;
  changedSince?: number | null;
  parentId?: string;
  now: number;
}

/** Statusy wynikające z filtra: `open` → otwarte, pusty albo `all` → brak ograniczenia. */
function statusesOf(status: string): readonly string[] {
  if (status === "open") return OPEN;
  if (status === "" || status === "all") return [];
  return [status];
}

/** Zadanie otwarte z terminem wcześniejszym niż teraz; sama data upływa z końcem doby UTC. */
function isOverdue(task: TaskView, now: number): boolean {
  const due = parseTime(String(task["due"] ?? ""));
  if (due === null) return false;
  const deadline = String(task["due"]).length === 10 ? due + DAY_SECONDS : due;
  return OPEN.includes(task.status) && deadline < now;
}

/** Zadanie zamknięte dawniej niż `doneDays` dni temu. */
function isOldDone(task: TaskView, now: number, doneDays: number): boolean {
  if (!RESOLVED.includes(task.status) || doneDays <= 0) return false;
  const closed = parseTime(String(task["closed_at"] ?? ""));
  return closed !== null && now - closed > doneDays * DAY_SECONDS;
}

/** Warunki na polach zadania: status, wykonawca, tag, zadanie nadrzędne i rewizja magazynu. */
function matchesFields(task: TaskView, criteria: TaskFilter, statuses: readonly string[]): boolean {
  const changed = criteria.changedSince;
  return !(
    (statuses.length > 0 && !statuses.includes(task.status)) ||
    (criteria.assignee && String(task[ASSIGNEE] ?? "") !== criteria.assignee) ||
    (criteria.tag && !((task["tags"] as string[] | undefined) ?? []).includes(criteria.tag)) ||
    (criteria.parentId && task["parent_id"] !== criteria.parentId) ||
    (changed !== null && changed !== undefined && !(typeof task["grev"] === "number" && task["grev"] > changed))
  );
}

/** Warunki wyliczane: gotowość, szukany tekst i przekroczony termin. */
function matchesContent(task: TaskView, byId: TaskMap, criteria: TaskFilter): boolean {
  const needle = (criteria.search ?? "").toLowerCase().trim();
  const text = (task.subject + " " + String(task["description"] ?? "") + " " + ((task["tags"] as string[] | undefined) ?? []).join(" ")).toLowerCase();
  return !((criteria.ready && !isReady(byId[task.id]!, byId)) || (needle && !text.includes(needle)) || (criteria.overdue && !isOverdue(task, criteria.now)));
}

/**
 * Zadania spełniające wszystkie warunki oraz liczba ukrytych starych zamkniętych (ukrywanie
 * działa tylko bez `includeDone` i bez jawnego filtra statusu).
 */
function filterTasks(items: TaskView[], byId: TaskMap, criteria: TaskFilter): { selected: TaskView[]; hidden: number } {
  const statuses = statusesOf(criteria.status ?? "");
  const hideOld = !(criteria.includeDone ?? true) && statuses.length === 0;
  const selected: TaskView[] = [];
  let hidden = 0;
  for (const task of items) {
    if (!matchesFields(task, criteria, statuses) || !matchesContent(task, byId, criteria)) continue;
    if (hideOld && isOldDone(task, criteria.now, criteria.doneDays ?? 7)) {
      hidden++;
      continue;
    }
    selected.push(task);
  }
  return { selected, hidden };
}

// --- Sortowanie i grupowanie ---
/**
 * Sortowanie wg priorytetu (pilne najpierw), czasu zmiany, czasu utworzenia albo numeru; remis
 * rozstrzyga numer.
 */
function sortTasks(items: TaskView[], sort: SortName = "id", order: "asc" | "desc" = "asc"): TaskView[] {
  const key = (task: TaskView): [number | string, number] => {
    const id = Number(task.id);
    if (sort === "priority") return [PRIORITY_RANK[String(task["priority"] ?? "normal")] ?? 2, id];
    if (sort === "updated") return [String(task["updated_at"] ?? ""), id];
    if (sort === "created") return [String(task["created_at"] ?? ""), id];
    return [id, id];
  };
  const sorted = [...items].sort((a, b) => {
    const [ka, ia] = key(a);
    const [kb, ib] = key(b);
    if (ka < kb) return -1;
    if (ka > kb) return 1;
    return ia - ib;
  });
  return order === "desc" ? sorted.reverse() : sorted;
}

/** Grupy w kolejności pierwszego wystąpienia; dla statusu w kolejności tablicy. */
function groupTasks(items: TaskView[], groupBy: string): Array<[string, TaskView[]]> {
  const groups = new Map<string, TaskView[]>();
  for (const task of items) {
    const tags = (task["tags"] as string[] | undefined) ?? [];
    const keys = groupBy === "tag" ? (tags.length > 0 ? tags : ["-"]) : groupBy === "status" ? [task.status] : [String(task[groupBy] || "-")];
    for (const key of keys) {
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(task);
    }
  }
  if (groupBy === "status") return BOARD_ORDER.filter((status) => groups.has(status)).map((status) => [status, groups.get(status)!]);
  return [...groups.entries()];
}

/** Widok zadania w danych listy: tylko niepuste pola z `LIST_FIELDS`. */
function lean(task: TaskView): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of LIST_FIELDS) {
    const value = task[key];
    if (value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0)) continue;
    out[key] = value;
  }
  return out;
}

// --- Liczniki, postęp i summary ---
/** Liczba zadań w każdym statusie. */
function counts(items: TaskView[]): Record<string, number> {
  const result: Record<string, number> = {};
  for (const status of STATUSES) result[status] = 0;
  for (const task of items) result[task.status] = (result[task.status] ?? 0) + 1;
  return result;
}

/** Postęp w procentach: zakończone / (wszystkie bez anulowanych), zaokrąglone. */
function progressPercent(count: Record<string, number>): number {
  const total = Object.values(count).reduce((sum, value) => sum + value, 0) - (count["cancelled"] ?? 0);
  return total ? Math.round((100 * (count["completed"] ?? 0)) / total) : 0;
}

/** Pole `progress` zadania jako liczba całkowita 0–100 albo `null`. */
function taskProgress(task: Record<string, unknown>): number | null {
  const value = task["progress"];
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 100 ? value : null;
}

/** Liczba zadań z postępem i średni postęp (połówki w górę); `[0, 0]` bez takich zadań. */
function progressStats(items: Array<Record<string, unknown>>): [number, number] {
  const values = items.map(taskProgress).filter((value): value is number => value !== null);
  if (values.length === 0) return [0, 0];
  const sum = values.reduce((total, value) => total + value, 0);
  return [values.length, Math.floor((2 * sum + values.length) / (2 * values.length))];
}

/** Dane widoku summary: liczniki niezerowe, postęp, gotowe do podjęcia i statystyki postępu. */
function summaryData(items: TaskView[], byId: TaskMap): Record<string, unknown> {
  const count = counts(items);
  const nonZero: Record<string, number> = {};
  for (const [status, value] of Object.entries(count)) if (value) nonZero[status] = value;
  const data: Record<string, unknown> = { total: items.length, counts: nonZero, progress: progressPercent(count), ready: sortTasks(items, "priority").filter((t) => isReady(byId[t.id]!, byId)).map((t) => t.id) };
  const [withProgress, average] = progressStats(items);
  if (withProgress) {
    data["progress_tasks"] = withProgress;
    data["progress_average"] = average;
  }
  return data;
}

// --- Drzewo i oś czasu ---
/**
 * Zadania w kolejności drzewa `parent_id` jako pary (głębokość, zadanie); sieroty są korzeniami.
 */
function treeOrder(items: TaskView[]): Array<[number, TaskView]> {
  const present = new Set(items.map((t) => t.id));
  const children = new Map<string, TaskView[]>();
  const roots: TaskView[] = [];
  for (const task of sortTasks(items, "id")) {
    const parent = task["parent_id"] as string | undefined;
    if (parent && present.has(parent)) {
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent)!.push(task);
    } else roots.push(task);
  }
  const ordered: Array<[number, TaskView]> = [];
  const stack: Array<[number, TaskView]> = [...roots].reverse().map((t) => [0, t]);
  while (stack.length > 0) {
    const [depth, task] = stack.pop()!;
    ordered.push([depth, task]);
    for (const child of [...(children.get(task.id) ?? [])].reverse()) stack.push([depth + 1, child]);
  }
  return ordered;
}

/** Grupa osi czasu wg `due` (UTC): overdue, today, this week (do niedzieli), later albo no due. */
function timelineGroup(task: TaskView, now: number): string {
  const due = parseTime(String(task["due"] ?? ""));
  if (due === null) return TIMELINE_GROUPS[4];
  const today = Math.floor(now / DAY_SECONDS);
  const day = Math.floor(due / DAY_SECONDS);
  const sunday = today + (6 - ((today + 3) % 7));
  if (day < today) return TIMELINE_GROUPS[0];
  if (day === today) return TIMELINE_GROUPS[1];
  return day <= sunday ? TIMELINE_GROUPS[2] : TIMELINE_GROUPS[3];
}

/** Zadania w kolejności osi czasu: grupa, termin rosnąco, potem kolejność wejściowa. */
function timelineSorted(items: TaskView[], now: number): TaskView[] {
  const key = (task: TaskView): [number, number] => [TIMELINE_GROUPS.indexOf(timelineGroup(task, now) as (typeof TIMELINE_GROUPS)[number]), parseTime(String(task["due"] ?? "")) ?? 0];
  return items.map((task, index) => ({ task, index, key: key(task) })).sort((a, b) => a.key[0] - b.key[0] || a.key[1] - b.key[1] || a.index - b.index).map((entry) => entry.task);
}

/** Grupa osi czasu z liczbą zadań, sumą szacunków i zadaniami. */
interface TimelineGroupData {
  name: string;
  count: number;
  estimate_min: number;
  tasks: TaskView[];
}

/** Niepuste grupy osi czasu w kolejności grup; zadania wg `timelineSorted`. */
function timelineGroups(items: TaskView[], now: number): TimelineGroupData[] {
  const members = new Map<string, TaskView[]>();
  for (const task of timelineSorted(items, now)) {
    const name = timelineGroup(task, now);
    if (!members.has(name)) members.set(name, []);
    members.get(name)!.push(task);
  }
  return TIMELINE_GROUPS.filter((name) => members.has(name)).map((name) => {
    const tasks = members.get(name)!;
    return { name, count: tasks.length, estimate_min: tasks.reduce((sum, t) => sum + (Number(t["estimate_min"]) || 0), 0), tasks };
  });
}

export { VIEWS, SORTS, GROUPS, BOARD_ORDER, LIST_FIELDS, TIMELINE_GROUPS, DAY_SECONDS, parseTime, unresolved, filterTasks, sortTasks, groupTasks, lean, counts, progressPercent, taskProgress, progressStats, summaryData, treeOrder, timelineGroup, timelineSorted, timelineGroups };
export type { ViewName, SortName, TaskFilter, TimelineGroupData };
