// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł tekstu widoków zadań. Odpowiada za wiersze list, summary, board, tree i timeline
// w postaci zwartej i Markdown, kartę zadania z historią oraz plik tablicy tasks.md.

import { iso } from "./graph.ts";
import type { HistoryEntry, TaskMap, TaskView } from "./graph.ts";
import { BOARD_ORDER, counts, groupTasks, progressPercent, progressStats, sortTasks, summaryData, taskProgress, timelineGroups, treeOrder, unresolved } from "./filters.ts";
import type { TimelineGroupData, ViewName } from "./filters.ts";
import { ASSIGNEE } from "./validation.ts";

// --- Pomocnicze: pary i pasek postępu ---
/** Wartość pary `klucz=wartość`: cudzysłów przy odstępie, `=` i `"`; puste w cudzysłowie. */
function kv(value: unknown): string {
  const text = String(value);
  if (!text || /[\s="]/.test(text)) return '"' + text.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n") + '"';
  return text;
}

/** Pasek postępu `[████░░░░░░] 40 %` o podanej szerokości; pełny blok = 100/szerokość procent. */
function progressBarText(value: number, width: number): string {
  const full = Math.max(0, Math.min(width, Math.floor((value * width) / 100)));
  return "[" + "█".repeat(full) + "░".repeat(width - full) + "] " + value + " %";
}

/** Tytuły sekcji tablicy wg statusu. */
const BOARD_TITLES: Record<string, string> = { in_progress: "In progress", pending: "Open", blocked: "Blocked", completed: "Done", cancelled: "Cancelled" };

/** Opcje renderowania tekstu: pasek postępu i jego szerokość. */
interface RenderOptions {
  progressBar: boolean;
  barWidth: number;
}

// --- Wiersz zadania i widoki zwarte ---
/** Wiersz zadania: `id<TAB>status<TAB>priority<TAB>temat` + pary owner/wait/due/tags i pasek. */
function row(task: TaskView, byId: TaskMap, options: RenderOptions, indent = "", withStatus = true): string {
  const cells = [task.id];
  if (withStatus) cells.push(task.status, String(task["priority"] ?? "normal"));
  const text = [...cells, task.subject.replace(/\n/g, " ")].join("\t");
  const extra: string[] = [];
  if (task[ASSIGNEE]) extra.push(ASSIGNEE + "=" + kv(task[ASSIGNEE]));
  const waiting = unresolved(task, byId);
  if (waiting.length > 0) extra.push("wait=" + waiting.join(","));
  if (task["due"]) extra.push("due=" + kv(task["due"]));
  const tags = (task["tags"] as string[] | undefined) ?? [];
  if (tags.length > 0) extra.push("tags=" + tags.join(","));
  const line = indent + text + (extra.length > 0 ? "\t" + extra.join(" ") : "");
  const value = options.progressBar ? taskProgress(task) : null;
  return value === null ? line : line + " " + progressBarText(value, options.barWidth);
}

/** Widok list: wiersze albo grupy z wcięciem; pusty daje `0`. */
function renderList(items: TaskView[], byId: TaskMap, groupBy: string, options: RenderOptions): string {
  if (items.length === 0) return "0";
  if (!groupBy) return items.map((t) => row(t, byId, options)).join("\n");
  const lines: string[] = [];
  for (const [name, members] of groupTasks(items, groupBy)) {
    lines.push(name);
    for (const t of members) lines.push(row(t, byId, options, "  ", groupBy !== "status"));
  }
  return lines.join("\n");
}

/** Widok summary: pary liczników, wiersz `ready=` i wiersz postępu przy pasku. */
function renderSummary(data: Record<string, unknown>, options: RenderOptions): string {
  if (!data["total"]) return "0";
  const pairs = ["total=" + data["total"], ...Object.entries(data["counts"] as Record<string, number>).map(([k, v]) => k + "=" + v), "progress=" + data["progress"] + "%"];
  const lines = [pairs.join(" ")];
  const ready = data["ready"] as string[];
  if (ready.length > 0) lines.push("ready=" + ready.join(","));
  if (options.progressBar && data["progress_tasks"]) lines.push("Progress: " + data["progress_tasks"] + " tasks with progress, average " + data["progress_average"] + " %");
  return lines.join("\n");
}

/** Widok board: nagłówki `<status> <liczba>` i wiersze bez statusu, priorytetowo. */
function renderBoard(items: TaskView[], byId: TaskMap, options: RenderOptions): string {
  if (items.length === 0) return "0";
  const lines: string[] = [];
  for (const [name, members] of groupTasks(items, "status")) {
    lines.push(name + " " + members.length);
    for (const t of sortTasks(members, "priority")) lines.push(row(t, byId, options, "  ", false));
  }
  return lines.join("\n");
}

/** Widok tree: wiersze z wcięciem dwóch spacji na głębokość. */
function renderTree(items: TaskView[], byId: TaskMap, options: RenderOptions): string {
  if (items.length === 0) return "0";
  return treeOrder(items).map(([depth, t]) => row(t, byId, options, "  ".repeat(depth))).join("\n");
}

/** Nagłówek grupy osi czasu `== nazwa (n) · m min ==` (minuty pomijane dla 0). */
function timelineHeader(group: TimelineGroupData): string {
  return "== " + group.name + " (" + group.count + ")" + (group.estimate_min ? " · " + group.estimate_min + " min" : "") + " ==";
}

/** Widok timeline: nagłówki grup i wiersze zadań. */
function renderTimeline(items: TaskView[], byId: TaskMap, now: number, options: RenderOptions): string {
  if (items.length === 0) return "0";
  const lines: string[] = [];
  for (const group of timelineGroups(items, now)) {
    lines.push(timelineHeader(group));
    for (const t of group.tasks) lines.push(row(t, byId, { ...options, progressBar: false }));
  }
  return lines.join("\n");
}

// --- Widoki Markdown ---
/** Tabela Markdown listy zadań. */
function renderMarkdownList(items: TaskView[], byId: TaskMap): string {
  if (items.length === 0) return "No tasks.";
  const lines = ["| id | status | priority | owner | subject | waiting on |", "|---|---|---|---|---|---|"];
  for (const t of items) lines.push("| " + [t.id, t.status, String(t["priority"] ?? "normal"), String(t[ASSIGNEE] ?? ""), t.subject.replace(/\|/g, "\\|"), unresolved(t, byId).join(", ")].join(" | ") + " |");
  return lines.join("\n");
}

/** Sekcje Markdown tablicy wg statusu. */
function renderMarkdownBoard(items: TaskView[]): string {
  if (items.length === 0) return "No tasks.";
  const lines: string[] = [];
  for (const [name, members] of groupTasks(items, "status")) {
    lines.push("## " + name + " (" + members.length + ")");
    for (const t of sortTasks(members, "priority")) lines.push("- " + t.id + ". " + t.subject + (t[ASSIGNEE] ? " (" + t[ASSIGNEE] + ")" : ""));
  }
  return lines.join("\n");
}

/** Drzewo Markdown z wcięciem. */
function renderMarkdownTree(items: TaskView[]): string {
  if (items.length === 0) return "No tasks.";
  return treeOrder(items).map(([depth, t]) => "  ".repeat(depth) + "- " + t.id + ". [" + t.status + "] " + t.subject).join("\n");
}

/** Summary Markdown: zdanie, tabela statusów i zadania do podjęcia. */
function renderMarkdownSummary(data: Record<string, unknown>): string {
  if (!data["total"]) return "No tasks.";
  const lines = ["Tasks: " + data["total"] + ", progress " + data["progress"] + "%", "", "| status | count |", "|---|---|"];
  for (const [k, v] of Object.entries(data["counts"] as Record<string, number>)) lines.push("| " + k + " | " + v + " |");
  const ready = data["ready"] as string[];
  if (ready.length > 0) lines.push("", "Ready: " + ready.join(", "));
  return lines.join("\n");
}

/** Oś czasu Markdown: nagłówki `##` i punkty z terminem. */
function renderMarkdownTimeline(items: TaskView[], now: number): string {
  if (items.length === 0) return "No tasks.";
  const lines: string[] = [];
  for (const group of timelineGroups(items, now)) {
    lines.push("## " + timelineHeader(group).replace(/^=+\s*|\s*=+$/g, ""));
    for (const t of group.tasks) lines.push("- " + t.id + ". [" + t.status + "] " + t.subject + (t["due"] ? " (due " + t["due"] + ")" : ""));
  }
  return lines.join("\n");
}

/** Tekst widoku w postaci zwartej albo Markdown. */
function renderView(view: ViewName, items: TaskView[], byId: TaskMap, markdown: boolean, groupBy: string, options: RenderOptions, now: number): string {
  if (view === "timeline") return markdown ? renderMarkdownTimeline(items, now) : renderTimeline(items, byId, now, options);
  if (view === "summary") {
    const data = summaryData(items, byId);
    return markdown ? renderMarkdownSummary(data) : renderSummary(data, options);
  }
  if (view === "board") return markdown ? renderMarkdownBoard(items) : renderBoard(items, byId, options);
  if (view === "tree") return markdown ? renderMarkdownTree(items) : renderTree(items, byId, options);
  return markdown ? renderMarkdownList(items, byId) : renderList(items, byId, groupBy, options);
}

// --- Karta zadania i historia ---
/** Zmiana wpisu historii: `old→new` dla pary, listy po przecinku. */
function changeText(value: unknown): string {
  if (Array.isArray(value) && value.length === 2 && !value.some((v) => typeof v === "string" && (v.startsWith("+") || v.startsWith("-")))) return String(value[0]) + "→" + String(value[1]);
  return Array.isArray(value) ? value.map(String).join(",") : String(value);
}

/** Wiersz historii `r<rev> <ts> <zdarzenie|zmiany>[ — komentarz]`. */
function historyLine(entry: HistoryEntry): string {
  const body = entry.event ?? Object.entries(entry.changes ?? {}).map(([field, value]) => field + ":" + changeText(value)).join(" ");
  const comment = entry.comment ? " — " + entry.comment : "";
  return ("r" + entry.rev + " " + entry.ts + " " + body + comment).trimEnd();
}

/** Sufiks ` · n %` wiersza zadania blokującego; pusty bez postępu. */
function progressSuffix(task: Record<string, unknown>): string {
  const percent = taskProgress(task);
  return percent === null ? "" : " · " + percent + " %";
}

/** Zadanie blokujące w karcie. */
interface BlockerInfo {
  id: string;
  status: string;
  subject: string;
  progress?: number;
}

/** Wiersze karty po wierszu pól: forma czynna, kryterium, postęp, opis, podsumowanie. */
function cardNotes(task: TaskView, description: string, barWidth: number): string[] {
  const lines: string[] = [];
  if (task["activeForm"]) lines.push("activeForm=" + kv(task["activeForm"]));
  if (task["done_when"]) lines.push("done_when=" + kv(task["done_when"]));
  const percent = taskProgress(task);
  if (percent !== null) lines.push("progress: " + percent + " % [" + "█".repeat(Math.floor((percent * barWidth) / 100)) + "░".repeat(barWidth - Math.floor((percent * barWidth) / 100)) + "]");
  if (description) lines.push(description);
  if (task["done_summary"]) lines.push("done_summary=" + kv(task["done_summary"]));
  return lines;
}

/** Karta zadania: tytuł, pary pól, notatki, blokady z stanem i wpisy historii. */
function renderCard(task: TaskView, blockers: BlockerInfo[], markdown: boolean, history: HistoryEntry[], descriptionMax: number, barWidth: number): string {
  const pairs: Array<[string, unknown]> = [[ASSIGNEE, task[ASSIGNEE]], ["tags", ((task["tags"] as string[] | undefined) ?? []).join(",")], ["blockedBy", task.blockedBy.join(",")], ["blocks", task.blocks.join(",")], ["parent", task["parent_id"]], ["due", task["due"]], ["estimate_min", task["estimate_min"]], ["rev", task["rev"]]];
  const line = pairs.filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => k + "=" + kv(v)).join(" ");
  let description = String(task["description"] ?? "");
  if (descriptionMax && description.length > descriptionMax) description = description.slice(0, descriptionMax).trimEnd() + "…";
  const priority = String(task["priority"] ?? "normal");
  const title = markdown ? "## " + task.id + ". " + task.subject + " [" + task.status + ", " + priority + "]" : [task.id, task.status, priority, task.subject].join("\t");
  const lines = [title, ...(line ? [line] : []), ...cardNotes(task, description, barWidth)];
  for (const blocker of blockers) lines.push("blocker " + blocker.id + " " + blocker.status + " " + blocker.subject + progressSuffix({ ...blocker }));
  for (const entry of history) lines.push(historyLine(entry));
  return lines.join("\n");
}

// --- Plik tablicy tasks.md ---
/** Licznik tablicy: otwarte (pending + blocked), w toku, zrobione. */
function boardCounter(count: Record<string, number>): string {
  return "open " + ((count["pending"] ?? 0) + (count["blocked"] ?? 0)) + " · in progress " + (count["in_progress"] ?? 0) + " · done " + (count["completed"] ?? 0);
}

/** Wiersz tablicy: znacznik, numer, temat (przekreślony dla completed) i notatki. */
function boardLine(task: TaskView, byId: TaskMap, options: RenderOptions): string {
  const mark = task.status === "completed" ? "x" : task.status === "cancelled" ? "-" : " ";
  const subject = task.status === "completed" ? "~~" + task.subject + "~~" : task.subject;
  const notes: string[] = [];
  if (task[ASSIGNEE]) notes.push("owner " + task[ASSIGNEE]);
  if (String(task["priority"] ?? "normal") !== "normal") notes.push("priority " + task["priority"]);
  if (task["due"]) notes.push("due " + task["due"]);
  const waiting = unresolved(task, byId);
  if (waiting.length > 0) notes.push("waiting on " + waiting.join(", "));
  const tags = (task["tags"] as string[] | undefined) ?? [];
  if (tags.length > 0) notes.push("tags " + tags.join(", "));
  if (task["done_summary"]) notes.push(String(task["done_summary"]));
  const value = options.progressBar ? taskProgress(task) : null;
  if (value !== null) notes.push("Progress " + progressBarText(value, options.barWidth));
  return "- [" + mark + "] **" + task.id + "** " + subject + (notes.length > 0 ? " — " + notes.join(" · ") : "");
}

/**
 * Zawartość `tasks.md`: nagłówek, licznik, sekcje wg statusu; kończy się jednym znakiem nowego
 * wiersza.
 */
function renderBoardFile(tasks: TaskMap, session: string, rev: number, now: number, options: RenderOptions): string {
  const items = sortTasks(Object.values(tasks) as unknown as TaskView[], "priority");
  const count = counts(items);
  const lines = ["# Session tasks " + session, "Updated: " + iso(now) + " · revision " + rev, "Counter: **" + boardCounter(count) + "** · blocked " + (count["blocked"] ?? 0) + " · cancelled " + (count["cancelled"] ?? 0) + " · progress " + progressPercent(count) + "%"];
  for (const status of BOARD_ORDER) {
    const members = items.filter((t) => t.status === status);
    if (members.length === 0) continue;
    lines.push("", "## " + BOARD_TITLES[status] + " (" + members.length + ")");
    for (const task of members) lines.push(boardLine(task, tasks, options));
  }
  if (items.length === 0) lines.push("", "No tasks.");
  return lines.join("\n") + "\n";
}

export { kv, progressBarText, row, renderList, renderSummary, renderBoard, renderTree, renderTimeline, timelineHeader, renderMarkdownList, renderMarkdownBoard, renderMarkdownTree, renderMarkdownSummary, renderMarkdownTimeline, renderView, historyLine, progressSuffix, renderCard, boardCounter, boardLine, renderBoardFile, progressStats };
export type { RenderOptions, BlockerInfo };
