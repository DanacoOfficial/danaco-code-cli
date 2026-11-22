// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: budowa raportu sesji (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł składa raport sesji z dziennika aktywności, ręcznych wpisów, zadań,
//   dowodów weryfikacji, operacji na plikach i rewizji repozytorium, porządkując treść w sekcje
//   wykonanych prac, problemów, decyzji, następnych kroków, dowodów i zmian; dodatkowo prezentuje
//   raport w postaci Markdown oraz składa zwięzłe streszczenie z ostatnimi pozycjami. Moduł
//   przetwarza dane w pamięci i nie wywołuje efektów ubocznych.
// Zależności: typ operacji z modułu bezpieczeństwa, funkcje wspólne oraz typy i procedury
//   klasyfikacji zadań, magazynu wpisów i dziennika aktywności.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { OperationRecord } from "../safety/index.ts";
import type { ActivityEvent, Scope } from "./activity.ts";
import { clip, etagOf } from "./common.ts";
import type { ReportItem, ReportMeta } from "./report-store.ts";
import { indexTasks, isBlocked, isDone, isReady, unresolved } from "./services.ts";
import type { EvidenceEntry, RevisionEntry, TaskEntry } from "./services.ts";

/** Klucze sekcji raportu w kolejności prezentacji. */
const SECTION_KEYS = ["done", "problem", "decision", "next", "evidence", "changes"] as const;
/** Pojedynczy klucz sekcji raportu z listy SECTION_KEYS. */
type SectionKey = (typeof SECTION_KEYS)[number];

/** Nagłówki sekcji raportu w postaci prezentacyjnej, przypisane do klucza sekcji. */
const SECTION_TITLES: Record<SectionKey, string> = { done: "Wykonane", problem: "Problemy", decision: "Decyzje", next: "Następne", evidence: "Dowody", changes: "Zmiany" };
const SECTION_LABELS: Record<SectionKey, string> = { done: "wykonane", problem: "problemy", decision: "decyzje", next: "następne", evidence: "dowody", changes: "zmiany" };

/** Kolejność sekcji w streszczeniu: najpierw to, co wymaga reakcji. */
const RECENT_ORDER: readonly SectionKey[] = ["problem", "next", "decision", "done", "evidence", "changes"];

/** Największa długość pozycji w streszczeniu `render`. */
const RECENT_CHARS = 110;

/** Narzędzia programu pomijane w zestawieniu wywołań, aby raport nie zmieniał się od własnych odczytów. */
const OWN_TOOLS = new Set(["Status", "Report"]);

/** Komplet danych wejściowych do złożenia raportu: zakres, zdarzenia, wpisy, zadania i pozostałe źródła. */
interface ReportSources {
  scope: Scope;
  session: string;
  generated: string;
  events: readonly ActivityEvent[];
  items: readonly ReportItem[];
  meta: ReportMeta;
  tasks: readonly TaskEntry[];
  evidence: readonly EvidenceEntry[];
  operations: readonly OperationRecord[];
  revisions: readonly RevisionEntry[];
  notes: readonly string[];
}

/** Złożony raport sesji: tytuł, streszczenie, zakres, sekcje z pozycjami, liczniki i podsumowanie źródeł. */
interface Report {
  title: string;
  summary: string;
  scope: Scope;
  session: string;
  generated: string;
  etag: string;
  sections: Record<SectionKey, string[]>;
  counts: Record<SectionKey, number>;
  sources: { events: number; tasks: number; items: number; evidence: number; operations: number; revisions: number };
  report_file?: string;
}

function evidenceNote(evidence: readonly EvidenceEntry[], ref: string | undefined): string {
  if (ref === undefined || ref === "") return "";
  const linked = evidence.filter((entry) => entry.id === ref || entry.ref === ref);
  return linked.map((entry) => " [dowód " + entry.id + ": " + entry.verdict + "]").join("");
}

function itemLines(sources: ReportSources, kind: ReportItem["kind"]): string[] {
  return sources.items
    .filter((item) => item.kind === kind)
    .map((item) => item.text + (item.ref === undefined ? "" : " [" + item.ref + "]") + (kind === "done" ? evidenceNote(sources.evidence, item.ref) : ""));
}

function tally(keys: readonly string[]): string[] {
  const counter = new Map<string, number>();
  for (const key of keys) counter.set(key, (counter.get(key) ?? 0) + 1);
  return [...counter].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0])).map(([key, total]) => key + " ×" + total);
}

function eventLabel(event: ActivityEvent): string {
  return event.tool + (event.command === null ? "" : "." + event.command);
}

/** Jeden wiersz zestawienia udanych wywołań narzędzi z liczbą powtórzeń. */
function callLines(events: readonly ActivityEvent[]): string[] {
  const calls = tally(events.filter((event) => event.status === "ok").map((event) => event.tool));
  return calls.length === 0 ? [] : ["Wywołania narzędzi: " + calls.join(", ")];
}

/** Zdarzenia nieudane; błąd zadania, które ma już odmowę strażnicy, nie jest liczony drugi raz. */
function failureLines(events: readonly ActivityEvent[]): string[] {
  const key = (event: ActivityEvent): string => event.session + "/" + (event.work ?? "");
  const denied = new Set(events.filter((event) => event.status === "denied" && event.work !== null).map(key));
  const failed = events.filter((event) => event.status !== "ok" && event.status !== "running" && !(event.status === "error" && denied.has(key(event))));
  return tally(failed.map((event) => eventLabel(event) + " " + event.status + (event.detail === "" ? "" : " (" + event.detail + ")")));
}

function taskLines(sources: ReportSources): { done: string[]; problems: string[]; pending: string[] } {
  const byId = indexTasks(sources.tasks);
  const done = sources.tasks.filter(isDone).map((task) => "Zadanie " + task.id + ": " + task.subject + (task.summary === undefined ? "" : " — " + task.summary) + evidenceNote(sources.evidence, task.id));
  const problems = sources.tasks
    .filter((task) => isBlocked(task, byId))
    .map((task) => {
      const waiting = unresolved(task, byId);
      return "Zadanie " + task.id + " zablokowane: " + task.subject + (waiting.length === 0 ? "" : " (czeka na " + waiting.join(", ") + ")");
    });
  const active = sources.tasks.filter((task) => task.status === "in_progress" && !isBlocked(task, byId)).map((task) => "W toku " + task.id + ": " + task.subject);
  const ready = sources.tasks.filter((task) => isReady(task, byId)).map((task) => "Do podjęcia " + task.id + ": " + task.subject);
  return { done, problems, pending: [...active, ...ready] };
}

function changeLines(sources: ReportSources): string[] {
  const operations = sources.operations.map((record) => {
    const added = record.files.reduce((sum, file) => sum + file.added, 0);
    const removed = record.files.reduce((sum, file) => sum + file.removed, 0);
    const paths = record.files.slice(0, 3).map((file) => file.path);
    const more = record.files.length > paths.length ? " (+" + (record.files.length - paths.length) + ")" : "";
    return record.id + " " + record.tool + ": plików " + record.files.length + " +" + added + " −" + removed + " — " + clip(record.summary, 80) + " [" + paths.join(", ") + more + "]";
  });
  const revisions = sources.revisions.map((revision) => "rewizja " + revision.hash.slice(0, 10) + ": " + revision.subject + (revision.files === undefined ? "" : " (plików " + revision.files + ")"));
  return [...operations, ...revisions];
}

/** Składa raport ze zdarzeń, wpisów ręcznych, zadań, dowodów i zmian; etag liczony jest z treści sekcji. */
function buildReport(sources: ReportSources, etagLength: number): Report {
  const events = sources.events.filter((event) => !OWN_TOOLS.has(event.tool));
  const tasks = taskLines(sources);
  const sections: Record<SectionKey, string[]> = {
    done: [...itemLines(sources, "done"), ...tasks.done, ...callLines(events)],
    problem: [...itemLines(sources, "problem"), ...failureLines(events), ...tasks.problems, ...sources.notes],
    decision: itemLines(sources, "decision"),
    next: [...itemLines(sources, "next"), ...tasks.pending],
    evidence: sources.evidence.map((entry) => entry.id + " " + entry.kind + " " + entry.verdict + ": " + entry.text + (entry.ref === undefined ? "" : " [" + entry.ref + "]")),
    changes: changeLines(sources),
  };
  const counts = Object.fromEntries(SECTION_KEYS.map((key) => [key, sections[key].length])) as Record<SectionKey, number>;
  const title = sources.meta.title ?? "Raport sesji " + sources.session;
  const summary = sources.meta.summary ?? "";
  return {
    title,
    summary,
    scope: sources.scope,
    session: sources.session,
    generated: sources.generated,
    etag: etagOf([title, summary, sources.scope, JSON.stringify(sections)], etagLength),
    sections,
    counts,
    sources: { events: events.length, tasks: sources.tasks.length, items: sources.items.length, evidence: sources.evidence.length, operations: sources.operations.length, revisions: sources.revisions.length },
  };
}

/** Przycina listę wierszy do limitu, dołączając wiersz z liczbą pozycji pominiętych, gdy limit jest dodatni. */
function capLines(lines: readonly string[], limit: number): string[] {
  return limit <= 0 || lines.length <= limit ? [...lines] : [...lines.slice(0, limit), "… +" + (lines.length - limit)];
}

function sourcesLine(report: Report): string {
  const sources = report.sources;
  return (
    "Źródła: zdarzeń " + sources.events + ", zadań " + sources.tasks + ", wpisów " + sources.items + ", dowodów " + sources.evidence + ", operacji " + sources.operations + ", rewizji " + sources.revisions +
    ". Zakres: " + report.scope + ". Sesja: " + report.session + ". Wygenerowano: " + report.generated + "."
  );
}

/** Raport w Markdown: tytuł, streszczenie, niepuste sekcje z liczbą pozycji i wiersz źródeł. */
function renderMarkdown(report: Report, maxLines: number): string {
  const parts = ["# " + report.title, ""];
  if (report.summary !== "") parts.push(report.summary, "");
  for (const key of SECTION_KEYS) {
    const lines = report.sections[key];
    if (lines.length === 0) continue;
    parts.push("## " + SECTION_TITLES[key] + " (" + lines.length + ")", "", ...capLines(lines, maxLines).map((line) => "- " + line), "");
  }
  parts.push("---", sourcesLine(report), "");
  return parts.join("\n");
}

/** Ostatnie pozycje sekcji wybierane naprzemiennie w kolejności ważności, najwyżej `shown`. */
function recentLines(report: Report, shown: number): string[] {
  const picked: string[] = [];
  for (let depth = 1; picked.length < shown; depth += 1) {
    let found = false;
    for (const key of RECENT_ORDER) {
      const line = report.sections[key].at(-depth);
      if (line === undefined || picked.length >= shown) continue;
      found = true;
      picked.push("[" + SECTION_LABELS[key] + "] " + clip(line, RECENT_CHARS));
    }
    if (!found) break;
  }
  return picked;
}

/** Liczniki niepustych sekcji; raport bez pozycji daje `pusty`. */
function countsLine(report: Report): string {
  const filled = SECTION_KEYS.filter((key) => report.counts[key] > 0);
  return filled.length === 0 ? "pusty" : filled.map((key) => SECTION_LABELS[key] + " " + report.counts[key]).join(", ");
}

/** Streszczenie raportu dla agenta: liczniki niepustych sekcji z etagiem, plik raportu (`file`) i ostatnie pozycje. */
function summaryText(report: Report, shown: number, file: string | undefined = report.report_file): string {
  const lines = ["raport: " + countsLine(report) + " | etag=" + report.etag];
  if (file !== undefined) lines.push("plik: " + file);
  return [...lines, ...recentLines(report, shown)].join("\n");
}

export { SECTION_KEYS, SECTION_TITLES, buildReport, renderMarkdown, summaryText, countsLine, capLines };
export type { SectionKey, Report, ReportSources };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
