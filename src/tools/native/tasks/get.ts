// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: narzędzie TaskGet programu zadań.
// Odpowiedzialność: moduł zwraca kartę zadania z opisem, kryterium ukończenia, powiązaniami i historią,
// dołącza na żądanie dowody oraz stan pracy w tle, a także udostępnia funkcje widoku publicznego
// zadania współdzielone z narzędziem listy.
// Zależności: moduł korzysta z warstwy narzędzi natywnych oraz modułów graph, input, model, render,
// runtime i store.

import { ToolError, defineTool } from "../core/index.ts";
import type { ToolContext, ToolResult } from "../core/index.ts";
import { blocksMap, isReady } from "./graph.ts";
import { OUTPUT, idList, idProperty, targetIds } from "./input.ts";
import type { Raw } from "./input.ts";
import { sortIds } from "./model.ts";
import type { HistoryEntry, StoreState, TaskMap, TaskRecord } from "./model.ts";
import { card, row } from "./render.ts";
import { finish, openStore, optionalService } from "./runtime.ts";
import type { AgentsService, VerifyService } from "./runtime.ts";
import { requireTasks } from "./store.ts";

/** Widok publiczny zadania: nazwy pól jak w parametrach, z zadaniami czekającymi i gotowością. */
function publicView(task: TaskRecord, tasks: TaskMap, history: HistoryEntry[] | null = null): Record<string, unknown> {
  const { assignee, history: full, grev, ...rest } = task;
  const view: Record<string, unknown> = { ...rest, blocks: sortIds(blocksMap(tasks)[task.id] ?? []), ready: isReady(task, tasks) };
  if (assignee !== undefined) view["owner"] = assignee;
  if (history !== null) view["history"] = history;
  return view;
}

/** Ogranicza widok do wskazanych pól; numer zadania zostaje zawsze. */
function selectFields(view: Record<string, unknown>, fields: readonly string[]): Record<string, unknown> {
  const selected: Record<string, unknown> = { id: view["id"] };
  for (const name of fields) if (view[name] !== undefined) selected[name] = view[name];
  return selected;
}

/** Jednowierszowy zapis widoku zadania: numer zadania i pary pole=wartość. */
function fieldsLine(view: Record<string, unknown>): string {
  const pairs = Object.entries(view).filter(([key]) => key !== "id").map(([key, value]) => key + "=" + (typeof value === "string" ? value : JSON.stringify(value)));
  return ["#" + String(view["id"]), ...pairs].join(" ");
}

/** Rewizja magazynu z parametru `unchanged_since` (`r12` albo `12`); `null` przy braku albo błędnym zapisie. */
function revisionOf(value: unknown): number | null {
  const match = /^r?(\d+)$/.exec(String(value ?? ""));
  return match === null ? null : Number(match[1]);
}

function historySlice(task: TaskRecord, mode: string, sinceRev: number): HistoryEntry[] {
  if (mode === "none") return [];
  const entries = sinceRev > 0 ? task.history.filter((entry) => entry.rev > sinceRev) : task.history;
  return mode === "full" || sinceRev > 0 ? entries : entries.slice(-1);
}

async function evidenceLine(context: ToolContext, id: string): Promise<string> {
  const verify = optionalService<VerifyService>(context, "verify");
  if (verify === null) return "dowody: pominięto, brak usługi verify";
  const items = await verify.evidence(id);
  if (items.length === 0) return "dowody: brak";
  return "dowody: " + items.map((item) => item.id + " " + (item.passed ? "✓" : "✗") + " " + (item.fresh ? "aktualny" : "nieaktualny") + " „" + item.claim + "”").join("; ");
}

async function workLines(context: ToolContext, task: TaskRecord): Promise<string[]> {
  const lines = (task.work_ids ?? []).map((id) => {
    const record = context.work.get(id);
    return "w tle: " + id + " " + (record === undefined ? "nieznane" : record.state + " " + record.tool);
  });
  if (task.assignee === undefined) return lines;
  const agents = optionalService<AgentsService>(context, "agents");
  if (agents === null) return [...lines, "agent: pominięto, brak usługi agents"];
  const info = await agents.describe(task.assignee);
  if (info !== null) lines.push("agent: " + info.id + " " + info.state + (info.note === undefined ? "" : " " + info.note));
  return lines;
}

async function extraLines(context: ToolContext, input: Raw, task: TaskRecord): Promise<string[]> {
  const lines: string[] = [];
  if (input["with_evidence"] === true) lines.push(await evidenceLine(context, task.id));
  if (input["with_work"] === true) lines.push(...(await workLines(context, task)));
  return lines;
}

function unchangedText(state: StoreState, tasks: readonly TaskRecord[], since: number | null): string | null {
  if (since === null) return null;
  return state.rev === since || tasks.every((task) => task.grev <= since) ? "bez zmian r" + String(state.rev) : null;
}

function historyFor(input: Raw, task: TaskRecord): HistoryEntry[] {
  const mode = typeof input["history"] === "string" ? input["history"] : input["verbosity"] === "verbose" ? "full" : "last";
  return historySlice(task, mode, typeof input["since_rev"] === "number" ? input["since_rev"] : 0);
}

/** Tekst jednego zadania: sam wiersz przy `quiet`, inaczej karta z danymi usług. */
async function taskText(context: ToolContext, input: Raw, task: TaskRecord, state: StoreState, history: HistoryEntry[], bar: boolean): Promise<string> {
  if (input["verbosity"] === "quiet") return row(task, state.tasks);
  const withBlockers = input["verbosity"] === "verbose" || input["with_blockers"] === true;
  return card(task, state.tasks, { history, withBlockers, bar, extra: await extraLines(context, input, task) });
}

async function run(input: Raw, context: ToolContext): Promise<ToolResult> {
  const ids = targetIds(input);
  if (ids.length === 0) throw new ToolError("invalid_argument", "Podaj taskId albo ids.");
  const store = openStore(context);
  const state = store.read();
  const tasks = requireTasks(state, ids);
  const unchanged = unchangedText(state, tasks, revisionOf(input["unchanged_since"]));
  if (unchanged !== null) return { text: unchanged, data: { unchanged: true, rev: state.rev } };
  const fields = Array.isArray(input["fields"]) ? (input["fields"] as string[]) : null;
  const views: Record<string, unknown>[] = [];
  const cards: string[] = [];
  for (const task of tasks) {
    const history = historyFor(input, task);
    const view = publicView(task, state.tasks, history);
    views.push(fields === null ? view : selectFields(view, fields));
    cards.push(fields === null ? await taskText(context, input, task, state, history, store.settings.progressBar) : fieldsLine(selectFields(view, fields)));
  }
  const compact = fields !== null || input["verbosity"] === "quiet";
  return finish(input["format"], [cards.join(compact ? "\n" : "\n\n")], { rev: state.rev, tasks: views }, store.takeWarnings());
}

/**
 * Definicja narzędzia TaskGet, które zwraca kartę zadania bez pustych pól: wiersz główny z rewizją, opis, kryterium ukończenia, zadania blokujące i czekające oraz ostatni wpis historii, a na żądanie dowody i zadania w tle. Narzędzie jest tylko do odczytu.
 */
const taskGet = defineTool<Raw>({
  name: "TaskGet",
  description:
    "Zwraca kartę zadania bez pustych pól: wiersz główny z rewizją, opis, kryterium ukończenia, zadania blokujące i czekające oraz ostatni wpis historii. " +
    "ids dodaje kolejne zadania w tym samym wywołaniu; with_evidence dopisuje dowody i ich aktualność, with_work zadania w tle i stan przypisanego agenta. " +
    "unchanged_since z rewizją poprzedniego wyniku zwraca samo potwierdzenie braku zmian. Do przeglądu wielu zadań służy TaskList.",
  sideEffects: "read",
  annotations: { readOnlyHint: true },
  inputSchema: {
    type: "object",
    properties: {
      taskId: idProperty("Numer zadania (do 9 cyfr). Domyślnie brak (wymagany, gdy ids jest pominięty)."),
      ids: idList("Dodatkowe numery zadań w tym samym wywołaniu. Domyślnie brak."),
      history: { type: "string", enum: ["none", "last", "full"], description: "Zakres historii: none, last (ostatni wpis) albo full. Domyślnie last." },
      since_rev: { type: "integer", minimum: 0, description: "Zwraca wpisy historii nowsze niż podana rewizja zadania; 0 wyłącza filtr. Domyślnie 0." },
      with_blockers: { type: "boolean", description: "Dopisuje status i temat zadań blokujących. Domyślnie false." },
      with_evidence: { type: "boolean", description: "Dopisuje dowody powiązane z zadaniem i ich aktualność (usługa verify). Domyślnie false." },
      with_work: { type: "boolean", description: "Dopisuje stan zadań w tle z work_ids oraz stan przypisanego agenta (usługa agents). Domyślnie false." },
      fields: { type: "array", maxItems: 30, items: { type: "string", pattern: "^[A-Za-z_]{1,30}$" }, description: "Nazwy pól do zwrócenia zamiast karty (na przykład status, priority, blockedBy). Domyślnie wszystkie." },
      unchanged_since: { type: "string", pattern: "^r?[0-9]+$", description: "Rewizja magazynu z poprzedniego wyniku (r12); bez zmian zadań zwraca samo potwierdzenie. Domyślnie brak." },
      ...OUTPUT,
    },
    additionalProperties: false,
  },
  run,
});

export { taskGet, publicView, selectFields, fieldsLine, revisionOf };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
