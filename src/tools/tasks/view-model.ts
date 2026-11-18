// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł widoków ViewModel podsystemu zadań. Odpowiada za panel potwierdzenia, karty zadań,
// tabelę listy ze stronicowaniem, drzewo, karty tablicy, pary summary i oś czasu.

import { cards, keyValue, log, panel, progress, table, timeline, tree, viewModel } from "../../view/index.ts";
import type { Card, KeyValueEntry, Severity, TableCell, TimelineEntry, TreeItem, ViewModel, ViewNode } from "../../view/index.ts";
import { groupTasks, parseTime, sortTasks, unresolved } from "./filters.ts";
import type { TimelineGroupData } from "./filters.ts";
import type { HistoryEntry, TaskMap, TaskView } from "./graph.ts";
import { historyLine } from "./render.ts";
import type { BlockerInfo } from "./render.ts";
import { ASSIGNEE } from "./validation.ts";

// --- Pomocnicze ---
/** Waga węzła wg statusu zadania: ukończone sukces, zablokowane ostrzeżenie, anulowane uwaga. */
function statusSeverity(status: string): Severity {
  if (status === "completed") return "success";
  if (status === "blocked") return "warning";
  if (status === "cancelled") return "notice";
  return "info";
}

/** Pary klucz–wartość z niepustych pól zadania. */
function taskFields(task: TaskView, byId: TaskMap): KeyValueEntry[] {
  const entries: KeyValueEntry[] = [{ key: "status", value: task.status, severity: statusSeverity(task.status) }, { key: "priority", value: String(task["priority"] ?? "normal") }];
  const optional: Array<[string, unknown]> = [[ASSIGNEE, task[ASSIGNEE]], ["tags", ((task["tags"] as string[] | undefined) ?? []).join(", ")], ["blockedBy", task.blockedBy.join(", ")], ["blocks", task.blocks.join(", ")], ["waiting on", unresolved(task, byId).join(", ")], ["parent", task["parent_id"]], ["due", task["due"]], ["estimate_min", task["estimate_min"]], ["progress", task["progress"] === undefined ? undefined : task["progress"] + " %"], ["done_when", task["done_when"]], ["done_summary", task["done_summary"]], ["rev", task["rev"]]];
  for (const [key, value] of optional) if (value !== undefined && value !== null && value !== "") entries.push({ key, value: String(value) });
  return entries;
}

/** Wiersz tabeli listy. */
function tableRow(task: TaskView, byId: TaskMap): TableCell[] {
  return [task.id, { text: task.status, severity: statusSeverity(task.status) }, String(task["priority"] ?? "normal"), task.subject, String(task[ASSIGNEE] ?? ""), unresolved(task, byId).join(","), String(task["due"] ?? ""), ((task["tags"] as string[] | undefined) ?? []).join(",")];
}

// --- Widoki narzędzi ---
/** Panel potwierdzenia TaskCreate i TaskUpdate: tytuł, pary i wiersze ostrzeżeń. */
function confirmationView(title: string, body: string, entries: KeyValueEntry[], warnings: string[]): ViewModel {
  const children: ViewNode[] = [keyValue(entries)];
  if (warnings.length > 0) children.push({ ...log(warnings), severity: "warning" });
  return viewModel({ ...panel(title, body), children });
}

/** Karty zadań TaskGet z polami, opisem, blokadami i historią. */
function cardsView(views: TaskView[], byId: TaskMap, blockers: Record<string, BlockerInfo[]>, histories: Record<string, HistoryEntry[]>): ViewModel {
  const items: Card[] = views.map((task) => {
    const lines = [String(task["description"] ?? "")].filter((line) => line.length > 0);
    for (const blocker of blockers[task.id] ?? []) lines.push("blocker " + blocker.id + " " + blocker.status + " " + blocker.subject);
    for (const entry of histories[task.id] ?? []) lines.push(historyLine(entry));
    const card: Card = { id: task.id, title: task.id + ". " + task.subject, severity: statusSeverity(task.status), fields: taskFields(task, byId) };
    if (lines.length > 0) card.body = lines.join("\n");
    return card;
  });
  return viewModel(cards(items));
}

/** Tabela widoku list ze stronicowaniem (strona z offsetu i rozmiaru). */
function listView(page: TaskView[], byId: TaskMap, total: number, offset: number): ViewModel {
  const columns = [{ key: "id", label: "id", align: "right" as const }, { key: "status", label: "status" }, { key: "priority", label: "priority" }, { key: "subject", label: "subject" }, { key: ASSIGNEE, label: ASSIGNEE }, { key: "wait", label: "wait" }, { key: "due", label: "due" }, { key: "tags", label: "tags" }];
  const node = table(columns, page.map((task) => tableRow(task, byId)));
  const size = Math.max(1, page.length);
  node.props.page = { index: Math.floor(offset / size), size, total };
  return viewModel({ ...node, title: "Tasks" });
}

/** Drzewo zadań wg `parent_id`; sieroty są korzeniami. */
function treeView(page: TaskView[]): ViewModel {
  const present = new Set(page.map((t) => t.id));
  const nodes = new Map<string, TreeItem>();
  for (const task of sortTasks(page, "id")) nodes.set(task.id, { id: task.id, label: task.id + ". " + task.subject, detail: task.status + ", " + String(task["priority"] ?? "normal"), severity: statusSeverity(task.status), expanded: true });
  const roots: TreeItem[] = [];
  for (const task of sortTasks(page, "id")) {
    const parent = task["parent_id"] as string | undefined;
    const node = nodes.get(task.id)!;
    if (parent && present.has(parent)) (nodes.get(parent)!.children ??= []).push(node);
    else roots.push(node);
  }
  return viewModel({ ...tree(roots), title: "Tasks tree" });
}

/** Karty tablicy: jedna karta na status z listą zadań posortowaną priorytetowo. */
function boardView(page: TaskView[]): ViewModel {
  const items: Card[] = groupTasks(page, "status").map(([status, members]) => ({ id: status, title: status + " (" + members.length + ")", severity: statusSeverity(status), body: sortTasks(members, "priority").map((t) => t.id + ". " + t.subject + (t[ASSIGNEE] ? " (" + t[ASSIGNEE] + ")" : "")).join("\n") }));
  return viewModel({ ...cards(items), title: "Board" });
}

/** Pary summary z paskiem postępu całości. */
function summaryView(data: Record<string, unknown>): ViewModel {
  const entries: KeyValueEntry[] = [{ key: "total", value: String(data["total"]) }];
  for (const [status, count] of Object.entries((data["counts"] as Record<string, number>) ?? {})) entries.push({ key: status, value: String(count), severity: statusSeverity(status) });
  const ready = (data["ready"] as string[]) ?? [];
  if (ready.length > 0) entries.push({ key: "ready", value: ready.join(", ") });
  if (data["progress_tasks"]) entries.push({ key: "progress_tasks", value: String(data["progress_tasks"]) + " (average " + String(data["progress_average"]) + " %)" });
  return viewModel({ ...panel("Summary"), children: [keyValue(entries), progress(Number(data["progress"] ?? 0), 100, "completed")] });
}

/** Oś czasu wg terminów: zadania bez terminu dostają chwilę bieżącą i szczegół grupy. */
function timelineView(groups: TimelineGroupData[], now: number): ViewModel {
  const entries: TimelineEntry[] = [];
  for (const group of groups)
    for (const task of group.tasks) {
      const due = parseTime(String(task["due"] ?? ""));
      entries.push({ at: (due ?? now) * 1000, label: task.id + ". " + task.subject, severity: group.name === "overdue" ? "warning" : statusSeverity(task.status), detail: group.name + (task["due"] ? " · due " + task["due"] : "") });
    }
  return viewModel({ ...timeline(entries), title: "Timeline" });
}

export { confirmationView, cardsView, listView, treeView, boardView, summaryView, timelineView, statusSeverity, taskFields };
