// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: prezentacja pulpitu sesji (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł zamienia złożony obiekt pulpitu sesji na postać tekstową według
//   wybranego poziomu szczegółowości: jednowierszowe podsumowanie, układ wierszy liczników na
//   sekcję albo układ rozszerzony z wykazami pozycji. Moduł jedynie formatuje dane; nie czyta
//   stanu systemu ani nie wywołuje efektów ubocznych.
// Zależności: funkcje formatujące z modułu funkcji wspólnych, formatowanie wiersza zdarzenia
//   z modułu dziennika aktywności oraz typy obiektu pulpitu z modułu budowy pulpitu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { activityLine } from "./activity.ts";
import { clip, counterText, sessionRef, shortDuration } from "./common.ts";
import type { Verbosity } from "./common.ts";
import { workLabel } from "./status-build.ts";
import type { AgentsSection, BudgetSection, ChangesSection, StatusSnapshot, WorkItem, WorkSection } from "./status-build.ts";
import type { AgentEntry, TaskEntry } from "./services.ts";

/** Wiersz rozstrzygający: odcisk stanu i liczba pozycji wymagających uwagi. */
function headLine(snapshot: StatusSnapshot): string {
  return "etag=" + snapshot.etag + " uwaga=" + snapshot.attention_total;
}

function attentionLines(snapshot: StatusSnapshot): string[] {
  const lines = snapshot.attention.map((item) => "! " + item);
  const hidden = snapshot.attention_total - snapshot.attention.length;
  return hidden > 0 ? [...lines, "! … +" + hidden] : lines;
}

function workItemLine(item: WorkItem): string {
  return "  " + item.id + " " + workLabel(item) + " " + item.state + " " + shortDuration(item.elapsed_ms) + (item.note === "" ? "" : " " + clip(item.note, 60));
}

function taskLine(task: TaskEntry): string {
  return "  " + task.id + " " + task.status + " " + clip(task.subject, 70) + (task.assignee === undefined ? "" : " @" + task.assignee);
}

function agentLine(agent: AgentEntry): string {
  const kind = [agent.type, agent.model].filter((part) => part !== undefined && part !== "").join(" ");
  return "  #" + agent.number + " " + agent.state + (kind === "" ? "" : " " + kind) + (agent.task === undefined ? "" : " " + clip(agent.task, 60));
}

function workCounters(work: WorkSection): string {
  const { items: _items, ...counters } = work;
  return "work: " + counterText(counters, ["running", "queued"]);
}

function agentsCounters(agents: AgentsSection): string {
  const { items: _items, ...counters } = agents;
  return "agents: " + counterText(counters, ["working"]);
}

function changesLine(changes: ChangesSection): string {
  const last = changes.items[0];
  const tail = last === undefined ? "" : "; ostatnia " + last.id + " " + last.tool;
  return "changes: operacji " + changes.operations + ", plików " + changes.files + " (+" + changes.added + " −" + changes.removed + "), do cofnięcia " + changes.undoable + tail;
}

function budgetLine(budget: BudgetSection): string {
  const limit = budget.limit === null ? "bez limitu" : budget.limit + " " + budget.unit + (budget.percent === null ? "" : " (" + budget.percent + "%)");
  return "budget: " + budget.spent + " / " + limit;
}

type SectionRenderer = (snapshot: StatusSnapshot, verbose: boolean, sessionDir: string) => string[];

/** Wiersze sekcji w kolejności pulpitu: licznik, a przy `verbose` także pozycje; sekcja pusta nie daje wierszy. */
const RENDERERS: SectionRenderer[] = [
  (snapshot, verbose) => {
    if (snapshot.tasks === undefined) return [];
    const { items, ...counters } = snapshot.tasks;
    return ["tasks: " + counterText(counters, ["open"]), ...(verbose ? items.map(taskLine) : [])];
  },
  (snapshot, verbose) => (snapshot.work === undefined ? [] : [workCounters(snapshot.work), ...(verbose ? snapshot.work.items.map(workItemLine) : [])]),
  (snapshot) => (snapshot.timers === undefined || snapshot.timers.length === 0 ? [] : ["timers: " + snapshot.timers.length, ...snapshot.timers.map(workItemLine)]),
  (snapshot, verbose) => (snapshot.agents === undefined ? [] : [agentsCounters(snapshot.agents), ...(verbose ? snapshot.agents.items.map(agentLine) : [])]),
  (snapshot) => {
    if (snapshot.activity === undefined || snapshot.activity.events === 0) return [];
    const { last_events: events, events: total, ok: _ok, running: _running, ...problems } = snapshot.activity;
    const rest = counterText(problems);
    return ["activity: " + total + (rest === "" ? "" : ", " + rest), ...events.map((event) => "  " + activityLine(event))];
  },
  (snapshot, verbose) => {
    if (snapshot.changes === undefined || snapshot.changes.operations === 0) return [];
    const items = verbose ? snapshot.changes.items.map((item) => "  " + item.id + " " + item.tool + " +" + item.added + " −" + item.removed + " " + clip(item.summary, 60)) : [];
    return [changesLine(snapshot.changes), ...items];
  },
  (snapshot) => (snapshot.budget === undefined ? [] : [budgetLine(snapshot.budget)]),
  (snapshot, verbose, sessionDir) => {
    if (snapshot.results === undefined) return [];
    const root = verbose ? "" : sessionDir;
    return ["results: " + sessionRef(root, snapshot.results.dir) + " (" + snapshot.results.files + ")" + (snapshot.results.report === null ? "" : "; raport " + sessionRef(root, snapshot.results.report))];
  },
  (snapshot) => (snapshot.warnings ?? []).map((warning) => "warning: " + warning),
];

/** Jeden wiersz pulpitu: odcisk, liczba pozycji wymagających uwagi i liczniki najważniejszych sekcji. */
function renderQuiet(snapshot: StatusSnapshot): string {
  const parts = [headLine(snapshot)];
  if (snapshot.tasks !== undefined) parts.push("tasks=" + snapshot.tasks.open + "/" + snapshot.tasks.blocked);
  if (snapshot.work !== undefined) parts.push("work=" + snapshot.work.running + "+" + snapshot.work.queued);
  if (snapshot.agents !== undefined) parts.push("agents=" + snapshot.agents.working + "/" + snapshot.agents.waiting);
  return parts.join(" ");
}

/** Tekst pulpitu: wiersz rozstrzygający, pozycje wymagające uwagi, potem po wierszu liczników na sekcję; ścieżki sesji w zapisie zwięzłym poza `verbose`. */
function renderStatus(snapshot: StatusSnapshot, verbosity: Verbosity, sessionDir: string): string {
  if (verbosity === "quiet") return renderQuiet(snapshot);
  const verbose = verbosity === "verbose";
  return [headLine(snapshot), ...attentionLines(snapshot), ...RENDERERS.flatMap((render) => render(snapshot, verbose, sessionDir))].join("\n");
}

export { renderStatus, renderQuiet };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
