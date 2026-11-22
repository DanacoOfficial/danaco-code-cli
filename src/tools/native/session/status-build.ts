// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: budowa pulpitu sesji (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł zbiera stan sesji z magazynów w pamięci oraz plików obszaru sesji
//   i składa obiekt pulpitu: zadania, zadania w tle i ich timery, agentów, dziennik aktywności,
//   zmiany plików, budżet, katalog wyników oraz pozycje wymagające uwagi i ostrzeżenia. Moduł
//   oblicza też skrót stanu sesji służący do stwierdzenia braku zmian. Operacje ograniczają się
//   do odczytu stanu; moduł nie modyfikuje magazynów ani plików.
// Zależności: rdzeń sektora narzędzi natywnych (obszary i rekordy zadań w tle), moduł
//   bezpieczeństwa operacji na plikach oraz moduły dziennika aktywności, funkcji wspólnych
//   i interfejsów programów współpracujących.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { NATIVE_AREA, RESULTS_DIRECTORY, isFinished } from "../core/index.ts";
import type { ToolContext, WorkRecord } from "../core/index.ts";
import { openSafety } from "../safety/index.ts";
import type { OperationRecord } from "../safety/index.ts";
import { attachExits, collectActivity, countActivity } from "./activity.ts";
import type { ActivityCounters, ActivityEvent } from "./activity.ts";
import { clip, etagOf, fileStamp } from "./common.ts";
import { countTasks, indexTasks, isBlocked, optionalService, readService, unresolved } from "./services.ts";
import type { AgentEntry, AgentsReader, BudgetEntry, CostReader, Reading, TaskCounters, TaskEntry, TasksReader } from "./services.ts";
import type { SessionSettings } from "./settings.ts";

/** Nazwy sekcji pulpitu w kolejności prezentacji. */
const SECTIONS = ["tasks", "work", "timers", "agents", "activity", "changes", "budget", "results", "warnings"] as const;
/** Pojedyncza nazwa sekcji pulpitu z listy SECTIONS. */
type Section = (typeof SECTIONS)[number];

/** Narzędzia, których własne wywołania nie zmieniają odcisku stanu sesji. */
const OWN_TOOLS = new Set(["Status"]);

/** Pojedyncze zadanie w tle w prezentacji pulpitu: identyfikator, narzędzie, stan i czas trwania. */
interface WorkItem {
  id: string;
  tool: string;
  command: string | null;
  state: string;
  elapsed_ms: number;
  timer: boolean;
  note: string;
}

/** Sekcja zadań w tle: liczniki według stanu oraz wykaz zadań aktywnych. */
interface WorkSection {
  running: number;
  queued: number;
  timers: number;
  done: number;
  error: number;
  stopped: number;
  lost: number;
  items: WorkItem[];
}

/** Sekcja agentów: liczniki według stanu oraz wykaz agentów niezakończonych. */
interface AgentsSection {
  working: number;
  waiting: number;
  done: number;
  error: number;
  items: AgentEntry[];
}

/** Pojedyncza operacja zmiany plików w prezentacji pulpitu: identyfikator, narzędzie i miary zmian. */
interface ChangeItem {
  id: string;
  tool: string;
  summary: string;
  files: number;
  added: number;
  removed: number;
}

/** Sekcja zmian plików: liczba operacji, plików i wierszy oraz liczba operacji możliwych do cofnięcia. */
interface ChangesSection {
  operations: number;
  files: number;
  added: number;
  removed: number;
  undoable: number;
  items: ChangeItem[];
}

/** Sekcja budżetu: stan budżetu kosztu uzupełniony o pozostałą wartość i procent wykorzystania. */
interface BudgetSection extends BudgetEntry {
  left: number | null;
  percent: number | null;
}

/** Obiekt pulpitu sesji; zapisywany także do pliku `status.json` w obszarze programu. */
interface StatusSnapshot {
  etag: string;
  session: string;
  attention: string[];
  attention_total: number;
  tasks?: TaskCounters & { items: TaskEntry[] };
  work?: WorkSection;
  timers?: WorkItem[];
  agents?: AgentsSection;
  activity?: ActivityCounters & { last_events: ActivityEvent[] };
  changes?: ChangesSection;
  budget?: BudgetSection;
  results?: { dir: string; files: number; report: string | null };
  warnings?: string[];
}

/** Zebrany stan magazynów potrzebny do obliczenia skrótu stanu i złożenia sekcji pulpitu. */
interface StatusSources {
  works: WorkRecord[];
  tasks: Reading<readonly TaskEntry[]>;
  agents: Reading<readonly AgentEntry[]>;
  stamps: string[];
}

/** Ostrzeżenia integratora o ochronie stanu Operatora (interfejs `session_warnings`): izolacja terminala i pieczęć. */
function protectionWarnings(context: ToolContext): string[] {
  return optionalService<{ warnings(): string[] }>(context, "session_warnings")?.warnings() ?? [];
}

/** Zbiera stan magazynów potrzebny do odcisku i sekcji; własne wywołania pulpitu są pomijane. */
async function gatherSources(context: ToolContext): Promise<StatusSources> {
  const works = context.work.list().filter((record) => !OWN_TOOLS.has(record.tool));
  const stamps: string[] = [fileStamp(join(context.session.dir, NATIVE_AREA, "safety", "journal.jsonl"))];
  const tasks = await readService<TasksReader, readonly TaskEntry[]>(context, "tasks", [], (service) => {
    stamps.push("tasks:" + (service.revision?.() ?? ""));
    return service.list();
  });
  const agents = await readService<AgentsReader, readonly AgentEntry[]>(context, "agents", [], (service) => {
    stamps.push("agents:" + (service.revision?.() ?? ""));
    return service.list();
  });
  const protection = protectionWarnings(context);
  if (protection.length > 0) stamps.push("protection:" + protection.join("|"));
  return { works, tasks, agents, stamps };
}

/** Odcisk stanu sesji z rewizji magazynów i stanów zadań, bez składania sekcji. */
function fingerprint(sources: StatusSources, length: number): string {
  const works = sources.works.map((record) => [record.id, record.state, record.timer ? "t" : "", record.note].join("|"));
  const tasks = sources.tasks.value.map((task) => [task.id, task.status, task.subject, (task.blockedBy ?? []).join(",")].join("|"));
  const agents = sources.agents.value.map((agent) => [agent.number, agent.state, agent.needsDecision === true ? "d" : ""].join("|"));
  return etagOf([...sources.stamps, ...works, "#", ...tasks, "#", ...agents], length);
}

function workItem(record: WorkRecord, nowMs: number): WorkItem {
  const from = record.startedAt ?? record.acceptedAt;
  return { id: record.id, tool: record.tool, command: record.command, state: record.state, elapsed_ms: Math.max(0, (record.endedAt ?? nowMs) - from), timer: record.timer, note: record.note };
}

function workSection(works: readonly WorkRecord[], nowMs: number, shown: number): WorkSection {
  const section: WorkSection = { running: 0, queued: 0, timers: 0, done: 0, error: 0, stopped: 0, lost: 0, items: [] };
  for (const record of works) {
    section[record.state] += 1;
    if (!isFinished(record) && record.timer) section.timers += 1;
  }
  const active = works.filter((record) => !isFinished(record)).sort((left, right) => left.acceptedAt - right.acceptedAt);
  section.items = active.slice(0, shown).map((record) => workItem(record, nowMs));
  return section;
}

function agentsSection(agents: readonly AgentEntry[], shown: number): AgentsSection {
  const section: AgentsSection = { working: 0, waiting: 0, done: 0, error: 0, items: [] };
  for (const agent of agents) {
    if (agent.needsDecision === true || agent.state === "waiting") section.waiting += 1;
    else if (agent.state === "working" || agent.state === "running") section.working += 1;
    else if (agent.state === "error" || agent.state === "failed") section.error += 1;
    else section.done += 1;
  }
  section.items = agents.filter((agent) => !["done", "completed", "stopped"].includes(agent.state)).slice(0, shown);
  return section;
}

function changeItem(record: OperationRecord): ChangeItem {
  const added = record.files.reduce((sum, file) => sum + file.added, 0);
  const removed = record.files.reduce((sum, file) => sum + file.removed, 0);
  return { id: record.id, tool: record.tool, summary: record.summary, files: record.files.length, added, removed };
}

/** Operacje zmian sesji z magazynu `native/safety`; brak dziennika oznacza brak zmian. */
function readOperations(context: ToolContext): OperationRecord[] {
  if (!existsSync(join(context.session.dir, NATIVE_AREA, "safety", "journal.jsonl"))) return [];
  try {
    return openSafety(context).changes.list().filter((record) => record.state === "committed");
  } catch {
    return [];
  }
}

function changesSection(operations: readonly OperationRecord[], shown: number): ChangesSection {
  const items = operations.map(changeItem);
  const paths = new Set(operations.flatMap((record) => record.files.map((file) => file.path)));
  const undoable = operations.filter((record) => record.undoes.length === 0 && record.files.some((file) => file.undoneBy === null)).length;
  return {
    operations: operations.length,
    files: paths.size,
    added: items.reduce((sum, item) => sum + item.added, 0),
    removed: items.reduce((sum, item) => sum + item.removed, 0),
    undoable,
    items: items.slice(0, shown),
  };
}

function resultsSection(context: ToolContext): { dir: string; files: number; report: string | null } {
  const dir = join(context.session.dir, NATIVE_AREA, RESULTS_DIRECTORY);
  const report = join(context.session.dir, NATIVE_AREA, "session", "report", "report.md");
  let files = 0;
  try {
    files = readdirSync(dir).length;
  } catch {
    files = 0;
  }
  return { dir, files, report: existsSync(report) ? report : null };
}

async function budgetSection(context: ToolContext, warnings: string[]): Promise<BudgetSection | undefined> {
  const reading = await readService<CostReader, BudgetEntry | null>(context, "cost", null, (service) => service.budget());
  if (reading.error !== "") warnings.push("budżet: błąd odczytu (" + clip(reading.error, 80) + ")");
  const entry = reading.value;
  if (entry === null) return undefined;
  const limited = entry.limit !== null && entry.limit > 0;
  return { ...entry, left: limited ? Math.max(0, (entry.limit ?? 0) - entry.spent) : null, percent: limited ? Math.round((entry.spent / (entry.limit ?? 1)) * 100) : null };
}

/** Etykieta zadania w tle: nazwa narzędzia uzupełniona o nazwę polecenia, gdy polecenie występuje. */
function workLabel(item: { tool: string; command: string | null }): string {
  return item.tool + (item.command === null ? "" : "." + item.command);
}

function failedWork(works: readonly WorkRecord[], nowMs: number, windowMs: number): string[] {
  const failed = works.filter((record) => (record.state === "error" || record.state === "lost") && nowMs - (record.endedAt ?? record.acceptedAt) <= windowMs);
  const newestFirst = failed.sort((left, right) => (right.endedAt ?? 0) - (left.endedAt ?? 0));
  return newestFirst.map((record) => record.id + " " + workLabel(record) + " " + record.state + (record.note === "" ? "" : ": " + clip(record.note, 70)));
}

function blockedTasks(tasks: readonly TaskEntry[]): string[] {
  const byId = indexTasks(tasks);
  return tasks
    .filter((task) => isBlocked(task, byId))
    .map((task) => {
      const waiting = unresolved(task, byId);
      return "zadanie " + task.id + " zablokowane: " + clip(task.subject, 60) + (waiting.length === 0 ? "" : " (czeka na " + waiting.join(", ") + ")");
    });
}

/** Pozycje wymagające uwagi: agenci czekający na decyzję, świeże błędy zadań w tle i zadania zablokowane. */
function attentionItems(snapshot: StatusSnapshot, sources: StatusSources, nowMs: number, windowMs: number): string[] {
  const deciding = sources.agents.value.filter((agent) => agent.needsDecision === true);
  const agents = deciding.map((agent) => "agent #" + agent.number + " czeka na decyzję" + (agent.task === undefined ? "" : ": " + clip(agent.task, 70)));
  return [
    ...(snapshot.agents === undefined ? [] : agents),
    ...(snapshot.work === undefined ? [] : failedWork(sources.works, nowMs, windowMs)),
    ...(snapshot.tasks === undefined ? [] : blockedTasks(sources.tasks.value)),
  ];
}

function warningLines(sources: StatusSources, context: ToolContext, tasks: TaskCounters | undefined): string[] {
  const found: string[] = [];
  const lost = sources.works.filter((record) => record.state === "lost").length;
  const queued = sources.works.filter((record) => record.state === "queued").length;
  if (lost > 0) found.push("zadania w tle utracone: " + lost);
  if (queued * 5 >= context.settings.queueMax * 4) found.push("kolejka zadań w tle: " + queued + " z " + context.settings.queueMax);
  if (tasks !== undefined && tasks.overdue > 0) found.push("zadania po terminie: " + tasks.overdue);
  if (sources.tasks.error !== "") found.push("zadania: błąd odczytu (" + clip(sources.tasks.error, 80) + ")");
  if (sources.agents.error !== "") found.push("agenci: błąd odczytu (" + clip(sources.agents.error, 80) + ")");
  found.push(...protectionWarnings(context));
  return found;
}

interface BuildOptions {
  sections: readonly Section[];
  activityLines: number;
  settings: SessionSettings;
  etag: string;
}

/** Sekcje liczone z magazynów w pamięci: zadania, zadania w tle, timery i agenci. */
function fillLive(snapshot: StatusSnapshot, sources: StatusSources, wanted: (name: Section) => boolean, nowMs: number, shown: number): void {
  if (wanted("tasks") && sources.tasks.connected) {
    const byId = indexTasks(sources.tasks.value);
    const open = sources.tasks.value.filter((task) => task.status === "in_progress" || isBlocked(task, byId));
    snapshot.tasks = { ...countTasks(sources.tasks.value), items: open.slice(0, shown) };
  }
  if (wanted("work")) snapshot.work = workSection(sources.works, nowMs, shown);
  if (wanted("timers")) snapshot.timers = sources.works.filter((record) => record.timer && !isFinished(record)).map((record) => workItem(record, nowMs));
  if (wanted("agents") && sources.agents.connected) snapshot.agents = agentsSection(sources.agents.value, shown);
}

/** Sekcje czytane z plików sesji i interfejsu kosztu: dziennik, zmiany, budżet, wyniki i ostrzeżenia. */
async function fillRecords(context: ToolContext, snapshot: StatusSnapshot, sources: StatusSources, wanted: (name: Section) => boolean, options: BuildOptions): Promise<void> {
  const warnings: string[] = [];
  if (wanted("activity")) {
    const events = collectActivity([join(context.session.dir, NATIVE_AREA)], 0).filter((event) => !OWN_TOOLS.has(event.tool));
    const byId = new Map(sources.works.map((record) => [record.id, record]));
    attachExits(events, context.session.id, (id) => byId.get(id));
    snapshot.activity = { ...countActivity(events), last_events: options.activityLines === 0 ? [] : events.slice(-options.activityLines) };
  }
  if (wanted("changes")) snapshot.changes = changesSection(readOperations(context), options.settings.ITEMS_SHOWN);
  if (wanted("budget")) {
    const budget = await budgetSection(context, warnings);
    if (budget !== undefined) snapshot.budget = budget;
  }
  if (wanted("results")) snapshot.results = resultsSection(context);
  if (wanted("warnings")) snapshot.warnings = [...warningLines(sources, context, snapshot.tasks), ...warnings];
}

/** Składa obiekt pulpitu z wybranych sekcji; sekcja bez podłączonego źródła jest pomijana. */
async function buildSnapshot(context: ToolContext, sources: StatusSources, options: BuildOptions): Promise<StatusSnapshot> {
  const { sections, settings } = options;
  const nowMs = context.clock.now();
  const wanted = (name: Section): boolean => sections.includes(name);
  const snapshot: StatusSnapshot = { etag: options.etag, session: context.session.id, attention: [], attention_total: 0 };
  fillLive(snapshot, sources, wanted, nowMs, settings.ITEMS_SHOWN);
  await fillRecords(context, snapshot, sources, wanted, options);
  const attention = attentionItems(snapshot, sources, nowMs, settings.ATTENTION_WINDOW_S * 1000);
  snapshot.attention = attention.slice(0, settings.ATTENTION_SHOWN);
  snapshot.attention_total = attention.length;
  return snapshot;
}

export { SECTIONS, gatherSources, fingerprint, buildSnapshot, workLabel };
export type { Section, StatusSnapshot, StatusSources, WorkItem, WorkSection, AgentsSection, ChangesSection, BudgetSection };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
