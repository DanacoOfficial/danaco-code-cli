// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/tasks/render.ts
// Responsibility:   moduł formatuje wiersze i karty zadań, widoki listy, tablicy, drzewa i osi czasu, pasek postępu, wpisy historii oraz tablicę Operatora, nie zmieniając stanu zadań.
// Dependencies:     moduł korzysta z modułów graph i model.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { blocksMap, isReady, treeOrder, unresolved } from "./graph.ts";
import { BOARD_ORDER, PRIORITY_RANK, STATUS_MARK, hashed, isResolved, sortIds } from "./model.ts";
import type { DoneWhen, HistoryEntry, Status, StoreState, TaskMap, TaskRecord, TrashEntry } from "./model.ts";

/** To sekcja widoku: tytuł (albo `null` dla wierszy bez grupy) i wiersze zadań. */
interface Section {
  title: string | null;
  rows: string[];
}

/** To opcje wiersza zadania: wyświetlanie statusu, paska postępu oraz wcięcie. */
interface RowOptions {
  withStatus?: boolean;
  bar?: boolean;
  indent?: string;
}

const DAY_MS = 86_400_000;
const BAR_WIDTH = 10;
const TIMELINE_TITLES = ["po terminie", "dziś", "ten tydzień", "później", "bez terminu", "zamknięte"] as const;
const BOARD_TITLES: Record<Status, string> = { in_progress: "W toku", pending: "Otwarte", blocked: "Zablokowane", completed: "Zrobione", cancelled: "Anulowane" };

/** To czas w zapisie ISO 8601 UTC z dokładnością do minuty. */
function stamp(ms: number): string {
  return new Date(ms).toISOString().slice(0, 16);
}

function progressBar(value: number): string {
  const full = Math.max(0, Math.min(BAR_WIDTH, Math.floor((value * BAR_WIDTH) / 100)));
  return "[" + "█".repeat(full) + "░".repeat(BAR_WIDTH - full) + "] " + String(value) + "%";
}

/** Termin `due` jako czas uniksowy w ms; sama data oznacza koniec dnia UTC. */
function dueEpoch(due: string | undefined): number | null {
  if (due === undefined) return null;
  const text = due.replace(" ", "T").replace(/Z$/, "");
  const parsed = Date.parse(text.length === 10 ? text + "T23:59:59Z" : text + "Z");
  return Number.isNaN(parsed) ? null : parsed;
}

/** Czy zadanie otwarte przekroczyło termin due względem podanego czasu. */
function isOverdue(task: TaskRecord, now: number): boolean {
  const due = dueEpoch(task.due);
  return due !== null && due < now && !isResolved(task.status);
}

/** To wiersz zadania bez pól pustych: `#12 ▶ high temat [tag] @przypisanie czeka:#3 termin:… 40%`. */
function row(task: TaskRecord, tasks: TaskMap, options: RowOptions = {}): string {
  const cells = ["#" + task.id];
  if (options.withStatus !== false) cells.push(STATUS_MARK[task.status]);
  if (task.priority !== "normal") cells.push(task.priority);
  cells.push(task.subject.replace(/\s*\n\s*/g, " "));
  if (task.tags.length > 0) cells.push("[" + task.tags.join(",") + "]");
  if (task.assignee !== undefined) cells.push("@" + task.assignee);
  const waiting = unresolved(task, tasks);
  if (waiting.length > 0) cells.push("czeka:" + waiting.map((id) => "#" + id).join(","));
  if (task.due !== undefined) cells.push("termin:" + task.due);
  if (task.progress !== undefined) cells.push(options.bar === true ? progressBar(task.progress) : String(task.progress) + "%");
  return (options.indent ?? "") + cells.join(" ");
}

/** To porównanie zadań według priorytetu, a przy równym priorytecie według numeru zadania. */
function byPriority(left: TaskRecord, right: TaskRecord): number {
  return PRIORITY_RANK[left.priority] - PRIORITY_RANK[right.priority] || Number(left.id) - Number(right.id);
}

function statusCounts(items: readonly TaskRecord[]): Record<Status, number> {
  const counts: Record<Status, number> = { in_progress: 0, pending: 0, blocked: 0, completed: 0, cancelled: 0 };
  for (const task of items) counts[task.status] += 1;
  return counts;
}

/** To postęp listy w procentach: zadania ukończone względem wszystkich poza anulowanymi. */
function overallProgress(counts: Record<Status, number>): number {
  const base = counts.in_progress + counts.pending + counts.blocked + counts.completed;
  return base === 0 ? 0 : Math.round((counts.completed * 100) / base);
}

/** To pierwszy wiersz podsumowania: liczba zadań, liczniki statusów bez zer, postęp i rewizja magazynu. */
function summaryLine(items: readonly TaskRecord[], rev: number): string {
  const counts = statusCounts(items);
  const marks = BOARD_ORDER.filter((status) => counts[status] > 0).map((status) => STATUS_MARK[status] + String(counts[status]));
  return ["zadań " + String(items.length), marks.join(" "), "postęp " + String(overallProgress(counts)) + "%", "r" + String(rev)].filter((part) => part !== "").join(" · ");
}

function groupKeys(task: TaskRecord, groupBy: string): string[] {
  if (groupBy === "status") return [task.status];
  if (groupBy === "priority") return [task.priority];
  if (groupBy === "owner") return [task.assignee ?? "bez przypisania"];
  return task.tags.length > 0 ? task.tags : ["bez tagu"];
}

/** To widok list z opcjonalnym grupowaniem według statusu, przypisania, tagu albo priorytetu. */
function listSections(items: readonly TaskRecord[], tasks: TaskMap, groupBy: string, bar: boolean): Section[] {
  if (groupBy === "") return [{ title: null, rows: items.map((task) => row(task, tasks, { bar })) }];
  const groups = new Map<string, TaskRecord[]>();
  for (const task of items) for (const key of groupKeys(task, groupBy)) groups.set(key, [...(groups.get(key) ?? []), task]);
  return [...groups.entries()].map(([name, members]) => ({
    title: name + " (" + String(members.length) + ")",
    rows: members.map((task) => row(task, tasks, { bar, withStatus: groupBy !== "status" })),
  }));
}

/** To widok tablicy: sekcje zadań w kolejności statusów, każda posortowana według priorytetu. */
function boardSections(items: readonly TaskRecord[], tasks: TaskMap, bar: boolean): Section[] {
  return BOARD_ORDER.map((status) => {
    const members = items.filter((task) => task.status === status).sort(byPriority);
    return { title: STATUS_MARK[status] + " " + status + " " + String(members.length), rows: members.map((task) => row(task, tasks, { bar, withStatus: false })) };
  }).filter((section) => section.rows.length > 0);
}

/** To widok drzewa: zadania w porządku pola parent_id z wcięciem według głębokości. */
function treeSections(items: TaskRecord[], tasks: TaskMap, bar: boolean): Section[] {
  return [{ title: null, rows: treeOrder(items).map(([depth, task]) => row(task, tasks, { bar, indent: "  ".repeat(depth) })) }];
}

/** Grupa widoku timeline; zadanie zamknięte trafia do grupy zamkniętych, bo termin dotyczy wyłącznie zadań otwartych. */
function timelineIndex(task: TaskRecord, now: number): number {
  if (isResolved(task.status)) return 5;
  const due = dueEpoch(task.due);
  if (due === null) return 4;
  if (due < now) return 0;
  if (stamp(due).slice(0, 10) === stamp(now).slice(0, 10)) return 1;
  return due - now <= 7 * DAY_MS ? 2 : 3;
}

/** To widok timeline: grupy według terminu z sumą `estimate_min`. */
function timelineSections(items: readonly TaskRecord[], tasks: TaskMap, now: number, bar: boolean): Section[] {
  const groups: TaskRecord[][] = TIMELINE_TITLES.map(() => []);
  for (const task of items) (groups[timelineIndex(task, now)] as TaskRecord[]).push(task);
  return groups
    .map((members, index) => {
      const minutes = members.reduce((sum, task) => sum + (task.estimate_min ?? 0), 0);
      const sorted = [...members].sort((left, right) => (left.due ?? "").localeCompare(right.due ?? "") || byPriority(left, right));
      return { title: TIMELINE_TITLES[index] + " (" + String(members.length) + ")" + (minutes > 0 ? " · " + String(minutes) + " min" : ""), rows: sorted.map((task) => row(task, tasks, { bar })) };
    })
    .filter((section) => section.rows.length > 0);
}

/** To widok kosza sesji: wiersz na usunięte zadanie z czasem usunięcia i planem usunięcia. */
function trashSections(trash: readonly TrashEntry[]): Section[] {
  return [{ title: null, rows: trash.map((entry) => "#" + entry.task.id + " " + entry.task.subject + " (usunięto " + stamp(entry.deletedAt) + ", " + entry.plan + ")") }];
}

/** Składa sekcje w tekst zwarty albo Markdown; brak wierszy daje `0`. */
function renderSections(sections: readonly Section[], markdown: boolean): string {
  const lines: string[] = [];
  for (const section of sections) {
    if (section.title !== null) lines.push(markdown ? "## " + section.title : section.title);
    const indent = section.title !== null && !markdown ? "  " : "";
    for (const line of section.rows) lines.push(markdown ? line.replace(/^(\s*)/, "$1- ") : indent + line);
  }
  return sections.every((section) => section.rows.length === 0) ? "0" : lines.join("\n");
}

/** To opis kryterium ukończenia zadania w postaci czytelnej dla człowieka. */
function doneWhenText(criterion: DoneWhen): string {
  if (typeof criterion === "string") return criterion;
  if ("command" in criterion) return "polecenie `" + criterion.command + "` z kodem " + String(criterion.expect_exit);
  return "dowód " + criterion.evidence;
}

function changeText(key: string, pair: [unknown, unknown]): string {
  const [from, to] = pair;
  const short = (value: unknown): string => (typeof value === "string" ? value : JSON.stringify(value));
  if (from === null) return key + " " + short(to);
  if (to === null) return key + " " + short(from) + "→∅";
  return key + (key === "status" || key === "priority" ? " " + short(from) + "→" + short(to) : "");
}

/** To wiersz historii: rewizja, czas, zmienione pola i komentarz wpisu. */
function historyLine(entry: HistoryEntry): string {
  const changes = Object.entries(entry.changes).map(([key, pair]) => changeText(key, pair));
  const comment = entry.comment === undefined ? "" : " „" + entry.comment + "”";
  return "r" + String(entry.rev) + " " + stamp(entry.at) + (changes.length > 0 ? " " + changes.join(", ") : "") + comment;
}

/** To opcje karty zadania: historia, wyświetlanie zadań blokujących, pasek postępu i dodatkowe wiersze. */
interface CardOptions {
  history: HistoryEntry[];
  withBlockers: boolean;
  bar: boolean;
  extra: string[];
}

function blockerText(id: string, tasks: TaskMap, detailed: boolean): string {
  const blocker = tasks[id];
  if (blocker === undefined) return "#" + id + " (brak)";
  return detailed ? "#" + id + " " + STATUS_MARK[blocker.status] + " " + blocker.subject : "#" + id + (isResolved(blocker.status) ? "✓" : "");
}

function cardDetails(task: TaskRecord): string[] {
  const lines: string[] = [];
  if (task.activeForm !== undefined) lines.push("forma czynna: " + task.activeForm);
  if (task.done_when !== undefined) lines.push("ukończone, gdy: " + doneWhenText(task.done_when));
  if (task.done_summary !== undefined) lines.push("podsumowanie: " + task.done_summary);
  if (task.parent_id !== undefined) lines.push("nadrzędne: #" + task.parent_id);
  if (task.estimate_min !== undefined) lines.push("szacunek: " + String(task.estimate_min) + " min");
  if (task.write_scope !== undefined) lines.push("zakres zapisu: " + task.write_scope.join(", "));
  if (task.budget !== undefined) lines.push("budżet: " + Object.entries(task.budget).map(([key, value]) => key + "=" + String(value)).join(" "));
  if (task.work_ids !== undefined) lines.push("zadania w tle: " + task.work_ids.join(" "));
  if (task.metadata !== undefined) lines.push("metadata: " + JSON.stringify(task.metadata));
  return lines;
}

/** To karta zadania bez pustych pól: wiersz główny, opis, kryterium, powiązania, dane dodatkowe i historia. */
function card(task: TaskRecord, tasks: TaskMap, options: CardOptions): string {
  const lines = [row({ ...task, blockedBy: [] }, tasks, { bar: options.bar }) + " · rev " + String(task.rev)];
  if (task.description !== "") lines.push(task.description);
  if (task.blockedBy.length > 0) lines.push("czeka na: " + task.blockedBy.map((id) => blockerText(id, tasks, options.withBlockers)).join(options.withBlockers ? "; " : " "));
  const waiting = blocksMap(tasks)[task.id] ?? [];
  if (waiting.length > 0) lines.push("blokuje: " + hashed(sortIds(waiting)));
  lines.push(...cardDetails(task), ...options.extra);
  if (options.history.length === 1) lines.push("historia: " + historyLine(options.history[0] as HistoryEntry));
  else if (options.history.length > 1) lines.push("historia:", ...options.history.map((entry) => "  " + historyLine(entry)));
  return lines.join("\n");
}

function boardNotes(task: TaskRecord, tasks: TaskMap, bar: boolean): string[] {
  const notes: string[] = [];
  if (task.assignee !== undefined) notes.push("wykonawca " + task.assignee);
  if (task.priority !== "normal") notes.push("priorytet " + task.priority);
  if (task.due !== undefined) notes.push("termin " + task.due);
  const waiting = unresolved(task, tasks);
  if (waiting.length > 0) notes.push("czeka na " + waiting.join(", "));
  if (task.tags.length > 0) notes.push("tagi " + task.tags.join(", "));
  if (task.done_when !== undefined && !isResolved(task.status)) notes.push("gotowe, gdy: " + doneWhenText(task.done_when));
  if (task.done_summary !== undefined) notes.push(task.done_summary);
  if (task.progress !== undefined) notes.push("postęp " + (bar ? progressBar(task.progress) : String(task.progress) + "%"));
  return notes;
}

function boardLine(task: TaskRecord, tasks: TaskMap, bar: boolean): string {
  const mark = task.status === "completed" ? "x" : task.status === "cancelled" ? "-" : " ";
  const subject = task.status === "completed" ? "~~" + task.subject + "~~" : task.subject;
  const notes = boardNotes(task, tasks, bar);
  return "- [" + mark + "] " + task.id + ". " + subject + (notes.length > 0 ? " — " + notes.join(" · ") : "");
}

/** To treść tablicy `tasks.md` dla Operatora: licznik, zadania gotowe do podjęcia i sekcje według statusu. */
function boardFile(state: StoreState, session: string, now: number, bar: boolean): string {
  const items = Object.values(state.tasks).sort(byPriority);
  const counts = statusCounts(items);
  const done = String(counts.completed) + "/" + String(items.length - counts.cancelled);
  const lines = [
    "# Zadania sesji " + session,
    "Aktualizacja: " + stamp(now) + " · rewizja " + String(state.rev),
    "Licznik: **" + done + "** · w toku " + String(counts.in_progress) + " · zablokowane " + String(counts.blocked) + " · anulowane " + String(counts.cancelled) + " · postęp " + String(overallProgress(counts)) + "%",
  ];
  const ready = items.filter((task) => isReady(task, state.tasks)).map((task) => task.id);
  if (ready.length > 0) lines.push("Gotowe do podjęcia: " + ready.join(", "));
  for (const status of BOARD_ORDER) {
    const members = items.filter((task) => task.status === status);
    if (members.length === 0) continue;
    lines.push("", "## " + BOARD_TITLES[status] + " (" + String(members.length) + ")", ...members.map((task) => boardLine(task, state.tasks, bar)));
  }
  if (items.length === 0) lines.push("", "Brak zadań.");
  if (state.trash.length > 0) lines.push("", "Kosz sesji: " + state.trash.map((entry) => entry.task.id).join(", "));
  return lines.join("\n") + "\n";
}

export { stamp, dueEpoch, isOverdue, row, byPriority, summaryLine, listSections, boardSections, treeSections, timelineSections, trashSections, renderSections, doneWhenText, historyLine, card, boardFile };
export type { Section, RowOptions, CardOptions };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
