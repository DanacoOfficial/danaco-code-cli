// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł składania raportu sesji (port report.py). Odpowiada za wpisy ręczne (items.jsonl,
// meta.json), zakres czasu, zbieranie zdarzeń i wpisów, sekcje raportu, statystyki i konfigurację.

import { appendFileSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { ToolError } from "../tool.ts";
import { iso, iterEvents } from "./activity.ts";
import type { ActivityEvent } from "./activity.ts";
import { mask } from "./guard.ts";
import { atomicWrite, counts, isReady, parseTime, sortTasks, unresolved } from "./taskfiles.ts";
import type { TaskRecord } from "./taskfiles.ts";

// --- Rodzaje wpisów, zakresy i stałe raportu ---
/** Rodzaje wpisów raportu w kolejności sekcji. */
const KINDS = ["done", "problem", "decision", "next"] as const;
/** Rodzaj wpisu raportu. */
type Kind = (typeof KINDS)[number];
/** Tytuły sekcji raportu. */
const SECTION_TITLES: Record<Kind, string> = { done: "Done", problem: "Problems", decision: "Decisions", next: "Next" };
/** Zakresy danych raportu. */
const SCOPES = ["session", "today", "all"] as const;
/** Statusy zdarzeń trafiające do sekcji problemów. */
const PROBLEM_STATUSES = new Set(["error", "denied", "limit", "exited"]);
/** Grupy liczników statystyk: pole wyniku → statusy zdarzeń. */
const STATS_GROUPS: Record<string, readonly string[]> = { errors: ["error", "limit"], denied: ["denied"], exited: ["exited"], stopped: ["stopped"] };
/** Rodzaje zdarzeń liczone jako praca w sekcji wykonanych. */
const WORK_KINDS = new Set(["write", "exec", "net"]);

/** Wpis ręczny raportu. */
interface ReportItem {
  kind: Kind;
  text: string;
  ref?: string;
  ts?: string;
}

/** Nagłówek raportu: tytuł i streszczenie. */
interface ReportMeta {
  title?: string;
  summary?: string;
}

/** Złożony raport: sekcje, nagłówek, źródła i opcjonalna ścieżka pliku. */
interface Report {
  sections: Partial<Record<Kind, string[]>>;
  title?: string;
  summary?: string;
  sources: { events: number; tasks: number; items: number };
  report_file?: string;
}

/** Granice wpisów raportu z ustawień. */
interface ItemLimits {
  perCall: number;
  textMax: number;
  refMax: number;
}

// --- Wpisy ręczne ---
/**
 * Czyści wpisy akcji add: niepusta lista do `perCall` obiektów o polach kind, text, ref; tekst
 * zwinięty do jednego odstępu i zamaskowany, pusty ref pomijany. Naruszenie to `invalid_argument`.
 */
function cleanItems(items: unknown, limits: ItemLimits): ReportItem[] {
  if (!Array.isArray(items) || items.length === 0) throw new ToolError("invalid_argument", "Field items must be a non-empty list of entries {kind, text, ref}.");
  if (items.length > limits.perCall) throw new ToolError("invalid_argument", "One call accepts at most " + limits.perCall + " entries.");
  const cleaned: ReportItem[] = [];
  for (const item of items) {
    if (typeof item !== "object" || item === null || Array.isArray(item) || Object.keys(item).some((key) => !["kind", "text", "ref"].includes(key)))
      throw new ToolError("invalid_argument", "A report entry must be an object with the fields kind, text and ref.");
    const entry = item as Record<string, unknown>;
    const text = entry.text;
    if (!(KINDS as readonly string[]).includes(String(entry.kind)) || typeof text !== "string" || text.trim() === "" || text.trim().length > limits.textMax)
      throw new ToolError("invalid_argument", "An entry requires kind (" + KINDS.join(", ") + ") and text up to " + limits.textMax + " characters.", 'Example: items=[{"kind":"done","text":"Test added"}].');
    const ref = entry.ref ?? "";
    if (typeof ref !== "string" || ref.length > limits.refMax) throw new ToolError("invalid_argument", "Field ref of an entry must be a string up to " + limits.refMax + " characters.");
    const result: ReportItem = { kind: entry.kind as Kind, text: mask(text.split(/\s+/).filter((part) => part !== "").join(" ")) };
    if (ref.trim() !== "") result.ref = mask(ref.trim());
    cleaned.push(result);
  }
  return cleaned;
}

/** Wpisy ręczne (items.jsonl, dopisywanie) i nagłówek (meta.json) raportu jednej sesji. */
class ReportLog {
  readonly directory: string;
  readonly itemsPath: string;
  readonly metaPath: string;

  constructor(directory: string) {
    this.directory = directory;
    this.itemsPath = join(directory, "items.jsonl");
    this.metaPath = join(directory, "meta.json");
  }

  /** Dopisuje wpisy ze znacznikiem czasu `nowMs`; zwraca liczbę dopisanych. */
  add(items: ReportItem[], nowMs: number): number {
    mkdirSync(this.directory, { recursive: true, mode: 0o770 });
    const data = items.map((item) => JSON.stringify({ ts: iso(nowMs), ...item }) + "\n").join("");
    appendFileSync(this.itemsPath, data, { encoding: "utf8", mode: 0o660 });
    return items.length;
  }

  /** Wpisy z pliku; uszkodzone wiersze i brak pliku pomijane. */
  items(): ReportItem[] {
    let raw: string;
    try {
      raw = readFileSync(this.itemsPath, "utf8");
    } catch {
      return [];
    }
    const result: ReportItem[] = [];
    for (const line of raw.split("\n")) {
      if (line.trim() === "") continue;
      try {
        const parsed: unknown = JSON.parse(line);
        if (typeof parsed === "object" && parsed !== null) result.push(parsed as ReportItem);
      } catch {
        continue;
      }
    }
    return result;
  }

  /** Zapisuje podane pola nagłówka (puste nie zmieniają istniejących). */
  setMeta(title: string, summary: string): void {
    const meta = this.meta();
    if (title) meta.title = title;
    if (summary) meta.summary = summary;
    if (Object.keys(meta).length) atomicWrite(this.metaPath, JSON.stringify(meta));
  }

  /** Nagłówek z pliku albo pusty obiekt. */
  meta(): ReportMeta {
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.metaPath, "utf8"));
      return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as ReportMeta) : {};
    } catch {
      return {};
    }
  }
}

/** Katalog raportów sesji. */
function reportsDir(sessionDir: string): string {
  return join(sessionDir, "reports");
}

// --- Zakres czasu i zbieranie danych ---
/** Dolna granica czasu zdarzeń (ISO UTC) albo pusty napis; niepoprawne `since` to błąd. */
function scopeStart(scope: string, since: string, nowMs: number): string {
  const parsed = since ? parseTime(since) : undefined;
  if (since && parsed === undefined) throw new ToolError("invalid_argument", "Field since must have the form YYYY-MM-DD or YYYY-MM-DDTHH:MM[:SS]Z.");
  let floor = parsed;
  if (scope === "today") {
    const midnight = nowMs - (nowMs % 86_400_000);
    floor = Math.max(floor ?? 0, midnight);
  }
  return floor === undefined ? "" : iso(floor);
}

/** Katalogi sesji zakresu: bieżąca albo wszystkie podkatalogi korzenia wyników (błąd → bieżąca). */
function scopeSessionDirs(scope: string, sessionDir: string, resultsRoot: string): string[] {
  if (scope === "session") return [sessionDir];
  try {
    const names = readdirSync(resultsRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => join(resultsRoot, entry.name))
      .sort();
    return names.length ? names : [sessionDir];
  } catch {
    return [sessionDir];
  }
}

/** Zdarzenia sesji zakresu od `start`, w kolejności `(ts, seq)`. */
function collectEvents(sessionDirs: string[], start: string): ActivityEvent[] {
  const events = sessionDirs.flatMap((directory) => iterEvents(directory)).filter((event) => String(event.ts ?? "") >= start);
  return events.sort((left, right) => String(left.ts ?? "").localeCompare(String(right.ts ?? "")) || (left.seq ?? 0) - (right.seq ?? 0));
}

/** Wpisy ręczne sesji zakresu od `start`, w kolejności czasu. */
function collectItems(sessionDirs: string[], start: string): ReportItem[] {
  const items = sessionDirs.flatMap((directory) => new ReportLog(reportsDir(directory)).items()).filter((item) => String(item.ts ?? "") >= start);
  return items.sort((left, right) => String(left.ts ?? "").localeCompare(String(right.ts ?? "")));
}

// --- Sekcje raportu ---
/** Przycina listę do `limit` pozycji z dopiskiem `… +n`; `limit` ≤ 0 nie przycina. */
function cap(lines: string[], limit: number): string[] {
  if (limit <= 0 || lines.length <= limit) return lines;
  return [...lines.slice(0, limit), "… +" + (lines.length - limit)];
}

/** Wiersze wpisów danego rodzaju z opcjonalnym `[ref]`. */
function itemLines(items: ReportItem[], kind: Kind): string[] {
  return items.filter((item) => item.kind === kind).map((item) => item.text + (item.ref ? " [" + item.ref + "]" : ""));
}

/** Wiersze pracy: `narzędzie ×n: cele` dla zdarzeń write/exec/net zakończonych ok. */
function workLines(events: ActivityEvent[], targetsShown: number): string[] {
  const groups = new Map<string, string[]>();
  for (const event of events)
    if (WORK_KINDS.has(String(event.kind)) && event.status === "ok") groups.set(String(event.tool), [...(groups.get(String(event.tool)) ?? []), String(event.target ?? "-")]);
  return [...groups].map(([tool, targets]) => {
    const unique = [...new Set(targets)];
    const shown = unique.slice(0, targetsShown).join(", ") + (unique.length > targetsShown ? " (+" + (unique.length - targetsShown) + ")" : "");
    return tool + " ×" + targets.length + ": " + shown;
  });
}

/** Wiersze niepowodzeń: `narzędzie cel: digest (×n)` dla statusów problemowych. */
function failureLines(events: ActivityEvent[]): string[] {
  const counter = new Map<string, number>();
  for (const event of events) {
    if (!PROBLEM_STATUSES.has(String(event.status))) continue;
    const key = String(event.tool) + " " + String(event.target ?? "-") + ": " + String(event.digest ?? "");
    counter.set(key, (counter.get(key) ?? 0) + 1);
  }
  return [...counter].map(([line, n]) => line + (n > 1 ? " (×" + n + ")" : ""));
}

/** Wiersze zadań: zakończone (done), zablokowane (problem), w toku i do podjęcia (next). */
function taskLines(tasks: TaskRecord[]): { done: string[]; problems: string[]; pending: string[] } {
  const byId: Record<string, TaskRecord> = Object.fromEntries(tasks.map((task) => [task.id, task]));
  const done = sortTasks(tasks.filter((task) => task.status === "completed"), "id").map((task) => "Task " + task.id + ": " + String(task.subject ?? "") + (task.done_summary ? " — " + task.done_summary : ""));
  const problems = sortTasks(tasks.filter((task) => task.status === "blocked"), "id").map((task) => {
    const waiting = unresolved(task, byId);
    return "Task " + task.id + " blocked: " + String(task.subject ?? "") + (waiting.length ? " (waiting for " + waiting.join(", ") + ")" : "");
  });
  const pending = sortTasks(tasks.filter((task) => task.status === "in_progress"), "priority").map((task) => "In progress " + task.id + ": " + String(task.subject ?? ""));
  pending.push(...sortTasks(tasks.filter((task) => isReady(task, byId)), "priority").map((task) => "Ready " + task.id + ": " + String(task.subject ?? "")));
  return { done, problems, pending };
}

/**
 * Składa sekcje done/problem/decision/next; puste sekcje są pomijane, każda ma najwyżej
 * `maxLines` pozycji (0 = bez granicy), wiersze są maskowane. `notes` trafiają do problemów.
 */
function buildReport(events: ActivityEvent[], tasks: TaskRecord[], items: ReportItem[], meta: ReportMeta, maxLines: number, targetsShown: number, notes: string[] = []): Report {
  const task = taskLines(tasks);
  const sections: Record<Kind, string[]> = {
    done: [...itemLines(items, "done"), ...task.done, ...workLines(events, targetsShown)],
    problem: [...itemLines(items, "problem"), ...failureLines(events), ...task.problems, ...notes],
    decision: itemLines(items, "decision"),
    next: [...itemLines(items, "next"), ...task.pending],
  };
  const report: Report = { sections: {}, sources: { events: events.length, tasks: tasks.length, items: items.length } };
  for (const kind of KINDS) if (sections[kind].length) report.sections[kind] = cap(sections[kind], maxLines).map((line) => mask(line));
  if (meta.title) report.title = mask(String(meta.title));
  if (meta.summary) report.summary = mask(String(meta.summary));
  return report;
}

/**
 * Pozycje sekcji ponad `maxLines` jako pary [rodzaj, wiersz] w kolejności sekcji (treść kursora).
 */
function overflowLines(sections: Partial<Record<Kind, string[]>>, maxLines: number): [Kind, string][] {
  if (maxLines <= 0) return [];
  return KINDS.flatMap((kind) => (sections[kind] ?? []).slice(maxLines).map((line): [Kind, string] => [kind, line]));
}

/** Strona pozycji [rodzaj, wiersz] zgrupowana w sekcje (tylko niepuste, w kolejności rodzajów). */
function pageSections(entries: [Kind, string][]): Partial<Record<Kind, string[]>> {
  const result: Partial<Record<Kind, string[]>> = {};
  for (const kind of KINDS) {
    const lines = entries.filter(([entryKind]) => entryKind === kind).map(([, line]) => line);
    if (lines.length) result[kind] = lines;
  }
  return result;
}

// --- Renderowanie tekstu ---
/**
 * Tekst zwarty: tytuł, streszczenie i sekcje (nagłówek bez wcięcia, pozycje z dwoma spacjami);
 * pusto → `0`.
 */
function renderReportText(report: { sections: Partial<Record<Kind, string[]>>; title?: string; summary?: string }): string {
  const lines: string[] = [];
  if (report.title) lines.push(report.title);
  if (report.summary) lines.push(report.summary);
  for (const kind of KINDS) {
    const section = report.sections[kind];
    if (section === undefined) continue;
    lines.push(SECTION_TITLES[kind], ...section.map((line) => "  " + line));
  }
  return lines.length ? lines.join("\n") : "0";
}

/** Markdown raportu: nagłówek, streszczenie, sekcje `##` z listami i stopka z chwilą i źródłami. */
function renderReportMarkdown(report: Report, generated: string): string {
  const lines = ["# " + (report.title ?? "Session report")];
  if (report.summary) lines.push("", report.summary);
  for (const kind of KINDS) {
    const section = report.sections[kind];
    if (section !== undefined) lines.push("", "## " + SECTION_TITLES[kind], ...section.map((line) => "- " + line));
  }
  lines.push("", "Generated " + generated + "; events " + report.sources.events + ", tasks " + report.sources.tasks + ", entries " + report.sources.items + ".");
  return lines.join("\n") + "\n";
}

/** Widok akcji show: tytuł, streszczenie i wpisy ręczne pogrupowane wg rodzaju. */
function renderItemsText(items: ReportItem[], meta: ReportMeta): string {
  const sections: Partial<Record<Kind, string[]>> = {};
  for (const kind of KINDS) {
    const lines = itemLines(items, kind);
    if (lines.length) sections[kind] = lines;
  }
  return renderReportText({ sections, ...meta });
}

export {
  KINDS,
  SECTION_TITLES,
  SCOPES,
  cleanItems,
  ReportLog,
  reportsDir,
  scopeStart,
  scopeSessionDirs,
  collectEvents,
  collectItems,
  buildReport,
  overflowLines,
  pageSections,
  renderReportText,
  renderReportMarkdown,
  renderItemsText,
  STATS_GROUPS,
};
export type { Kind, ReportItem, ReportMeta, Report, ItemLimits };
