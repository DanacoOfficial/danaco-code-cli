// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: narzędzie TaskList programu zadań.
// Odpowiedzialność: moduł przedstawia zadania sesji w widokach podsumowania, listy, tablicy, drzewa,
// osi czasu i kosza z filtrami, grupowaniem i stronicowaniem oraz wskazuje zadanie do podjęcia i
// ścieżkę krytyczną zależności.
// Zależności: moduł korzysta z warstwy narzędzi natywnych oraz modułów get, graph, input, model,
// render, runtime i store.

import { ToolError, defineTool } from "../core/index.ts";
import type { ToolContext, ToolResult } from "../core/index.ts";
import { fieldsLine, publicView, revisionOf, selectFields } from "./get.ts";
import { criticalPath, isReady, pickNext } from "./graph.ts";
import { OUTPUT } from "./input.ts";
import type { Raw } from "./input.ts";
import { OPEN, STATUSES, hashed, isResolved } from "./model.ts";
import type { StoreState, TaskRecord } from "./model.ts";
import { boardSections, byPriority, isOverdue, listSections, renderSections, row, summaryLine, timelineSections, trashSections, treeSections } from "./render.ts";
import type { Section } from "./render.ts";
import { finish, openStore } from "./runtime.ts";
import type { TaskStore } from "./store.ts";

const DAY_MS = 86_400_000;
type Check = (task: TaskRecord) => boolean;

function statusCheck(status: unknown): Check | null {
  if (status === undefined || status === "all") return null;
  if (status === "open") return (task) => OPEN.includes(task.status);
  return (task) => task.status === status;
}

function searchCheck(needle: string): Check {
  const lowered = needle.toLowerCase();
  return (task) => (task.subject + "\n" + task.description + "\n" + task.tags.join(" ")).toLowerCase().includes(lowered);
}

/** Buduje filtry z parametrów; zadania zamknięte dawniej niż `LIST_DONE_DAYS` są ukryte bez jawnego statusu i `include_done`. */
function buildChecks(input: Raw, state: StoreState, store: TaskStore): Check[] {
  const now = store.now();
  const checks: Check[] = [];
  const byStatus = statusCheck(input["status"]);
  if (byStatus !== null) checks.push(byStatus);
  if (input["status"] === undefined && input["include_done"] !== true) {
    const horizon = now - store.settings.listDoneDays * DAY_MS;
    checks.push((task) => !isResolved(task.status) || (task.closed_at ?? task.updated) >= horizon);
  }
  if (typeof input["owner"] === "string" || typeof input["owner"] === "number") checks.push((task) => task.assignee === String(input["owner"]));
  if (typeof input["tag"] === "string") checks.push((task) => task.tags.includes(String(input["tag"])));
  if (typeof input["search"] === "string" && input["search"] !== "") checks.push(searchCheck(input["search"]));
  if (input["ready"] === true) checks.push((task) => isReady(task, state.tasks));
  if (input["overdue"] === true) checks.push((task) => isOverdue(task, now));
  if (typeof input["changed_since"] === "number") checks.push((task) => task.grev > Number(input["changed_since"]));
  return checks;
}

const SORTERS: Record<string, (left: TaskRecord, right: TaskRecord) => number> = {
  id: (left, right) => Number(left.id) - Number(right.id),
  priority: byPriority,
  updated: (left, right) => left.updated - right.updated || Number(left.id) - Number(right.id),
  created: (left, right) => left.created - right.created || Number(left.id) - Number(right.id),
};

function selectItems(input: Raw, state: StoreState, store: TaskStore): TaskRecord[] {
  const checks = buildChecks(input, state, store);
  const items = Object.values(state.tasks).filter((task) => checks.every((check) => check(task)));
  items.sort(SORTERS[String(input["sort"] ?? "id")] ?? SORTERS["id"]);
  return input["order"] === "desc" ? items.reverse() : items;
}

interface Page {
  items: TaskRecord[];
  nextCursor: string | null;
  remaining: number;
}

/** Strona widoku list według `limit` i `offset` albo `cursor`; `limit` 0 wyłącza podział. */
function pageOf(items: TaskRecord[], input: Raw): Page {
  const limit = typeof input["limit"] === "number" ? input["limit"] : 0;
  const start = typeof input["cursor"] === "string" ? Number(input["cursor"].slice(1)) : typeof input["offset"] === "number" ? input["offset"] : 0;
  if (limit === 0) return { items: items.slice(start), nextCursor: null, remaining: 0 };
  const remaining = Math.max(0, items.length - start - limit);
  return { items: items.slice(start, start + limit), nextCursor: remaining > 0 ? "o" + String(start + limit) : null, remaining };
}

/** Widok summary: liczniki oraz zadania gotowe do podjęcia do limitu, najpilniejsze najpierw. */
function summaryLines(items: TaskRecord[], state: StoreState, limit: number, bar: boolean): string[] {
  if (items.length === 0) return ["0 · r" + String(state.rev)];
  const ready = items.filter((task) => isReady(task, state.tasks)).sort(byPriority);
  const lines = [summaryLine(items, state.rev)];
  if (ready.length === 0) return lines;
  lines.push("gotowe " + String(ready.length) + ":", ...ready.slice(0, limit).map((task) => row(task, state.tasks, { bar })));
  if (ready.length > limit) lines.push("… +" + String(ready.length - limit));
  return lines;
}

function nextLines(state: StoreState): string[] {
  const choice = pickNext(state.tasks);
  if (choice === null) return ["brak zadań gotowych do podjęcia"];
  return [row(choice.task, state.tasks) + " — " + choice.reason];
}

function criticalLines(state: StoreState, verbose: boolean): string[] {
  const path = criticalPath(state.tasks);
  if (path.ids.length === 0) return ["brak otwartych zadań"];
  const head = "ścieżka krytyczna (" + String(path.ids.length) + (path.minutes > 0 ? ", " + String(path.minutes) + " min" : "") + "): " + path.ids.map((id) => "#" + id).join(" → ");
  return verbose ? [head, ...path.ids.map((id) => row(state.tasks[id] as TaskRecord, state.tasks))] : [head];
}

function viewSections(view: string, items: TaskRecord[], state: StoreState, input: Raw, store: TaskStore): Section[] {
  const bar = store.settings.progressBar;
  if (view === "board") return boardSections(items, state.tasks, bar);
  if (view === "tree") return treeSections(items, state.tasks, bar);
  if (view === "timeline") return timelineSections(items, state.tasks, store.now(), bar);
  if (view === "trash") return trashSections(state.trash);
  return listSections(items, state.tasks, String(input["group_by"] ?? ""), bar);
}

/** Wynik szybkich pytań (`unchanged_since`, `next`, `critical_path`) albo `null`, gdy potrzebny jest widok. */
function shortcut(input: Raw, state: StoreState): ToolResult | null {
  const since = revisionOf(input["unchanged_since"]);
  if (since !== null && since === state.rev) return { text: "bez zmian r" + String(state.rev), data: { unchanged: true, rev: state.rev } };
  if (input["next"] === true) {
    const choice = pickNext(state.tasks);
    return finish(input["format"], nextLines(state), { rev: state.rev, next: choice === null ? null : choice.task.id, reason: choice?.reason ?? null });
  }
  if (input["critical_path"] === true) return finish(input["format"], criticalLines(state, input["verbosity"] === "verbose"), { rev: state.rev, ...criticalPath(state.tasks) });
  return null;
}

function listText(view: string, page: Page, items: TaskRecord[], state: StoreState, input: Raw, store: TaskStore): string[] {
  const fields = Array.isArray(input["fields"]) ? (input["fields"] as string[]) : null;
  if (fields !== null) return page.items.map((task) => fieldsLine(selectFields(publicView(task, state.tasks), fields)));
  if (input["verbosity"] === "quiet") return [page.items.length === 0 ? "0" : hashed(page.items.map((task) => task.id))];
  if (view === "summary") return summaryLines(items, state, typeof input["limit"] === "number" && input["limit"] > 0 ? input["limit"] : store.settings.readyLimit, store.settings.progressBar);
  const lines = [renderSections(viewSections(view, page.items, state, input, store), input["format"] === "markdown")];
  if (page.nextCursor !== null) lines.push("dalej: cursor=" + page.nextCursor + " (pozostało " + String(page.remaining) + ")");
  if (input["verbosity"] === "verbose") lines.push(summaryLine(items, state.rev));
  return lines;
}

async function run(input: Raw, context: ToolContext): Promise<ToolResult> {
  const store = openStore(context);
  const state = store.read();
  const quick = shortcut(input, state);
  if (quick !== null) return quick;
  const view = String(input["view"] ?? "summary");
  if (view === "timeline" && input["group_by"] !== undefined) throw new ToolError("invalid_argument", "Parametr group_by nie łączy się z view=timeline.", "Grupowanie działa w view=list.");
  const items = selectItems(input, state, store);
  const page = view === "list" ? pageOf(items, input) : { items, nextCursor: null, remaining: 0 };
  const fields = Array.isArray(input["fields"]) ? (input["fields"] as string[]) : null;
  const views = page.items.map((task) => (fields === null ? publicView(task, state.tasks) : selectFields(publicView(task, state.tasks), fields)));
  const data = { rev: state.rev, total: items.length, items: views, next_cursor: page.nextCursor };
  return finish(input["format"], listText(view, page, items, state, input, store), data, store.takeWarnings());
}

/**
 * Definicja narzędzia TaskList, które pokazuje zadania sesji: podsumowanie ze statusami, postępem i rewizją magazynu, zadanie do podjęcia w następnej kolejności oraz ścieżkę krytyczną zależności. Narzędzie jest tylko do odczytu.
 */
const taskList = defineTool<Raw>({
  name: "TaskList",
  description:
    "Pokazuje zadania sesji. Bez parametrów zwraca podsumowanie: liczniki statusów, postęp, rewizję magazynu (r12) i zadania gotowe do podjęcia. " +
    "next=true wskazuje jedno zadanie do podjęcia teraz z uzasadnieniem, critical_path=true najdłuższy łańcuch zależności z sumą estimate_min. " +
    "Widoki: summary, list (z filtrami, grupowaniem i stronami), board, tree, timeline (według terminu due) oraz trash (kosz sesji). " +
    "Wiersz zadania: `#12 ▶ high temat [tag] @przypisanie czeka:#3 termin:2026-11-20 40%` (○ pending, ▶ in_progress, ■ blocked, ✓ completed, ✗ cancelled). " +
    "Zadania zamknięte ponad 7 dni temu są ukryte bez include_done albo jawnego statusu. Wynik TaskCreate i TaskUpdate zawiera potwierdzenie, więc nie wywołuj TaskList po każdej zmianie; kartę zadania zwraca TaskGet.",
  sideEffects: "read",
  annotations: { readOnlyHint: true },
  inputSchema: {
    type: "object",
    properties: {
      status: { type: "string", enum: [...STATUSES, "open", "all"], description: "Filtr statusu: wartość statusu, open (pending, in_progress, blocked) albo all. Domyślnie all." },
      owner: { type: ["string", "integer"], maxLength: 80, description: "Filtr po przypisaniu zadania: numer agenta albo nazwa adresata. Domyślnie brak." },
      tag: { type: "string", maxLength: 40, description: "Filtr tagu: dokładna nazwa tagu. Domyślnie brak." },
      view: { type: "string", enum: ["summary", "list", "board", "tree", "timeline", "trash"], description: "Widok: summary, list, board, tree, timeline albo trash (zadania usunięte, do przywrócenia przez TaskUpdate action=restore). Domyślnie summary." },
      ready: { type: "boolean", description: "Zwraca tylko zadania pending bez otwartych zadań blokujących. Domyślnie false." },
      include_done: { type: "boolean", description: "Pokazuje także zadania zamknięte ponad 7 dni temu. Domyślnie false." },
      sort: { type: "string", enum: ["priority", "updated", "created", "id"], description: "Sortowanie: priority, updated, created albo id. Domyślnie id." },
      order: { type: "string", enum: ["asc", "desc"], description: "Kierunek sortowania: asc albo desc. Domyślnie asc." },
      group_by: { type: "string", enum: ["status", "owner", "tag", "priority"], description: "Grupowanie widoku list: status, przypisanie, tag albo priority. Domyślnie brak." },
      search: { type: "string", maxLength: 200, description: "Tekst szukany w temacie, opisie i tagach (bez wielkości liter). Domyślnie brak." },
      overdue: { type: "boolean", description: "Zwraca tylko otwarte zadania po terminie due. Domyślnie false." },
      changed_since: { type: "integer", minimum: 0, description: "Zwraca zadania zmienione po rewizji magazynu (liczba z r12 w wyniku). Domyślnie brak." },
      limit: { type: "integer", minimum: 0, maximum: 10000, description: "Rozmiar strony widoku list albo liczba zadań gotowych w summary; 0 oznacza brak podziału. Domyślnie 0." },
      offset: { type: "integer", minimum: 0, description: "Liczba pominiętych zadań widoku list. Domyślnie 0." },
      cursor: { type: "string", pattern: "^o[0-9]+$", description: "Wskaźnik kolejnej strony widoku list z wiersza „dalej”. Domyślnie brak." },
      next: { type: "boolean", description: "Zwraca jedno zadanie do podjęcia teraz (priorytet, termin, liczba odblokowanych zadań) z uzasadnieniem. Domyślnie false." },
      critical_path: { type: "boolean", description: "Zwraca najdłuższy łańcuch zależności otwartych zadań z sumą estimate_min. Domyślnie false." },
      fields: { type: "array", maxItems: 30, items: { type: "string", pattern: "^[A-Za-z_]{1,30}$" }, description: "Nazwy pól zwracanych dla każdego zadania zamiast wiersza. Domyślnie wiersz zadania." },
      unchanged_since: { type: "string", pattern: "^r?[0-9]+$", description: "Rewizja magazynu z poprzedniego wyniku (r12); zgodna zwraca samo potwierdzenie braku zmian bez renderowania. Domyślnie brak." },
      ...OUTPUT,
    },
    additionalProperties: false,
  },
  run,
});

export { taskList };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
