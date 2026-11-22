// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: narzędzie Report programu sesji (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzie Report, które bez udziału modelu składa raport
//   sesji z dziennika aktywności, zadań, operacji na plikach i ręcznych wpisów oraz udostępnia
//   polecenia zapisu raportu do pliku, eksportu do wybranej postaci, dopisania wpisów, podglądu
//   wpisów, statystyk, zdarzeń dziennika i wykazu konfiguracji. Pełna treść raportu jest
//   utrwalana w pliku w obszarze sesji, a wynik polecenia zawiera streszczenie.
// Zależności: rdzeń sektora narzędzi natywnych (defineCommandTool, ToolError, obszary, typy),
//   moduł bezpieczeństwa operacji na plikach oraz moduły dziennika aktywności, funkcji wspólnych,
//   budowy, eksportu, statystyk i magazynu raportu, interfejsów programów współpracujących
//   i ustawień Operatora.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync } from "node:fs";
import { join } from "node:path";
import { NATIVE_AREA, ToolError, defineCommandTool, isoStamp } from "../core/index.ts";
import type { JsonSchemaProperty, ToolContext, ToolResult } from "../core/index.ts";
import { openSafety } from "../safety/index.ts";
import type { OperationRecord } from "../safety/index.ts";
import { ACTIVITY_STATUSES, SCOPES, activityLine, attachExits, beforeCursor, withoutCall, collectActivity, collectMetrics, cursorOf, matchesStatus, scopeDirectories, scopeStart } from "./activity.ts";
import type { ActivityEvent, Scope } from "./activity.ts";
import { OUTPUT_PROPERTIES, clip, counterText, parseSince, sessionRef, shapeOutput, verbosityOf } from "./common.ts";
import { buildReport, renderMarkdown, summaryText } from "./report-build.ts";
import type { Report } from "./report-build.ts";
import { exportReport, reportFileName } from "./report-export.ts";
import { buildStats, maskedConfig, renderConfig, renderStats } from "./report-stats.ts";
import { KINDS, REPORT_AREA, addItems, cleanItems, readItems, readMeta, saveMeta } from "./report-store.ts";
import type { AddOutcome, ReportItem, ReportMeta } from "./report-store.ts";
import { countTasks, readService } from "./services.ts";
import type { EvidenceEntry, GitReader, RevisionEntry, TaskEntry, TasksReader, VerifyReader } from "./services.ts";
import { EXPORT_FORMATS, sessionSettings } from "./settings.ts";
import type { ExportFormat, SessionSettings } from "./settings.ts";

type Input = Record<string, unknown>;

/** Zakres jednego wywołania: ustawienia Operatora, katalogi sesji i dolna granica czasu. */
interface Frame {
  settings: SessionSettings;
  scope: Scope;
  startMs: number;
  directories: string[];
  nativeDir: string;
}

const DESCRIPTION =
  "Składa raport sesji (wykonane, problemy, decyzje, następne, dowody, zmiany) z dziennika aktywności, zadań, operacji na plikach i wpisów ręcznych bez udziału modelu; pełna treść trafia do pliku w katalogu sesji.\n\n" +
  "# Instrukcje\n" +
  "- render (domyślne) zapisuje report.md i zwraca liczniki niepustych sekcji, plik i ostatnie pozycje; export zapisuje raport jako md, html albo json.\n" +
  "- Ścieżka pliku zaczyna się od nazwy zmiennej katalogu sesji; postać bezwzględną daje verbosity=verbose i pole report_file przy format=json.\n" +
  "- add dopisuje items, title i summary; te same pola przyjmują render i export, więc dopisanie i raport mieszczą się w jednym wywołaniu.\n" +
  "- show zwraca wpisy ręczne, stats liczniki zdarzeń oraz czas i znaki na narzędzie, activity zdarzenia dziennika (statuses, tools, limit, cursor), config zmienne DANACO_TOOLS_SESSION_*; te polecenia startują poza kolejką zadań.\n" +
  "- scope wybiera sesję bieżącą, dzień albo wszystkie sesje; since ustawia dolną granicę czasu.\n\n" +
  "NIE należy przepisywać raportu do wyniku ani wpisywać do niego treści poufnych. NIE należy używać do zarządzania zadaniami; służy do tego TaskUpdate.\n\n" +
  'Przykład: action "render", items [{"kind": "done", "text": "Testy przechodzą", "ref": "ev-3"}].';

const ENTRY_PROPERTIES: Record<string, JsonSchemaProperty> = {
  title: { type: "string", maxLength: 2000, description: "Tytuł raportu zapisywany przed wykonaniem polecenia; dłuższy od limitu Operatora (domyślnie 120 znaków) jest odrzucany. Domyślnie bez zmiany." },
  summary: { type: "string", maxLength: 10000, description: "Streszczenie raportu zapisywane przed wykonaniem polecenia; dłuższe od limitu Operatora (domyślnie 600 znaków) jest odrzucane. Domyślnie bez zmiany." },
  items: {
    type: "array",
    minItems: 1,
    maxItems: 500,
    items: {
      type: "object",
      properties: {
        kind: { type: "string", enum: KINDS, description: "Rodzaj wpisu: done, problem, decision albo next. Domyślnie brak (wymagany)." },
        text: { type: "string", minLength: 1, description: "Treść wpisu. Domyślnie brak (wymagany)." },
        ref: { type: "string", description: "Odnośnik wpisu: identyfikator dowodu, zadania, operacji albo ścieżka. Domyślnie brak." },
      },
      required: ["kind", "text"],
      additionalProperties: false,
    },
    description: "Wpisy raportu {kind: done, problem, decision albo next; text; ref opcjonalny}; ref równy identyfikatorowi dowodu wiąże wpis z dowodem. Domyślnie brak.",
  },
};

/** Zakres danych raportu; polecenia `add` i `config` go nie przyjmują, bo nie czytają danych zakresu. */
const SCOPE_PROPERTIES: Record<string, JsonSchemaProperty> = {
  scope: { type: "string", enum: SCOPES, description: "Zakres danych: session, today albo all. Domyślnie session." },
  since: { type: "string", maxLength: 40, description: "Dolna granica czasu UTC w formacie RRRR-MM-DD albo RRRR-MM-DDTGG:MM:SSZ. Domyślnie bez granicy." },
};

function frameOf(input: Input, context: ToolContext): Frame {
  const settings = sessionSettings(context.env);
  if (!settings.REPORT_ENABLED) throw new ToolError("disabled", "Narzędzie Report jest wyłączone przez Operatora.");
  const scope = (typeof input["scope"] === "string" ? input["scope"] : "session") as Scope;
  const since = typeof input["since"] === "string" && input["since"].trim() !== "" ? parseSince(input["since"]) : null;
  return { settings, scope, startMs: scopeStart(scope, since, context.clock.now()), directories: scopeDirectories(scope, context.session.dir, settings), nativeDir: join(context.session.dir, NATIVE_AREA) };
}

function itemsInScope(frame: Frame): ReportItem[] {
  const floor = frame.startMs <= 0 ? "" : isoStamp(frame.startMs);
  return frame.directories
    .flatMap((directory) => readItems(directory))
    .filter((item) => item.ts >= floor)
    .sort((left, right) => (left.ts === right.ts ? 0 : left.ts < right.ts ? -1 : 1));
}

/** Dopisuje wpisy, tytuł i streszczenie podane w wywołaniu; brak pól nie zmienia raportu. */
function applyEntries(input: Input, context: ToolContext, frame: Frame): { outcome: AddOutcome | null; meta: ReportMeta } {
  const items = input["items"] === undefined ? null : cleanItems(input["items"], context, frame.settings);
  const meta = saveMeta(context, frame.nativeDir, typeof input["title"] === "string" ? input["title"] : undefined, typeof input["summary"] === "string" ? input["summary"] : undefined, frame.settings);
  return { outcome: items === null ? null : addItems(context, frame.nativeDir, items), meta };
}

function operationsInScope(context: ToolContext, frame: Frame): OperationRecord[] {
  if (!existsSync(join(frame.nativeDir, "safety", "journal.jsonl"))) return [];
  try {
    const records = openSafety(context).changes.list();
    return records.filter((record) => record.state === "committed" && record.at >= frame.startMs).reverse();
  } catch {
    return [];
  }
}

/** Zdarzenia zakresu z kodami wyjścia z rejestru rdzenia, bez przyjęcia bieżącego wywołania. */
function scopeEvents(context: ToolContext, frame: Frame): ActivityEvent[] {
  const events = withoutCall(collectActivity(frame.directories, frame.startMs), context.session.id, context.call.id);
  attachExits(events, context.session.id, (id) => context.work.get(id));
  return events;
}

/** Składa raport zakresu z dziennika, wpisów ręcznych, operacji na plikach i interfejsów innych programów. */
async function composeReport(context: ToolContext, frame: Frame): Promise<Report> {
  const events = collectActivity(frame.directories, frame.startMs);
  const tasks = await readService<TasksReader, readonly TaskEntry[]>(context, "tasks", [], (service) => service.list());
  const evidence = await readService<VerifyReader, readonly EvidenceEntry[]>(context, "verify", [], (service) => service.list());
  const sinceMs = frame.startMs > 0 ? frame.startMs : Date.parse(events[0]?.ts ?? isoStamp(context.clock.now()));
  const revisions = await readService<GitReader, readonly RevisionEntry[]>(context, "git", [], (service) => service.revisions(sinceMs));
  const notes = [
    ["zadania", tasks.error],
    ["dowody", evidence.error],
    ["rewizje", revisions.error],
  ].flatMap(([label, error]) => (error === "" ? [] : [label + ": błąd odczytu (" + clip(error ?? "", 80) + ")"]));
  return buildReport(
    {
      scope: frame.scope,
      session: context.session.id,
      generated: isoStamp(context.clock.now()),
      events,
      items: itemsInScope(frame),
      meta: readMeta(frame.nativeDir),
      tasks: tasks.value,
      evidence: evidence.value,
      operations: operationsInScope(context, frame),
      revisions: revisions.value,
      notes,
    },
    frame.settings.ETAG_LEN,
  );
}

function addedText(outcome: AddOutcome): string {
  const kinds = Object.fromEntries(KINDS.map((kind) => [kind, outcome.added.filter((item) => item.kind === kind).length]));
  const detail = counterText(kinds);
  return "dodano " + outcome.added.length + (detail === "" ? "" : " (" + detail + ")") + (outcome.duplicates === 0 ? "" : ", pominięto powtórzone " + outcome.duplicates) + "; razem " + outcome.total;
}

async function runAdd(input: Input, context: ToolContext): Promise<ToolResult> {
  const frame = frameOf(input, context);
  if (input["items"] === undefined && input["title"] === undefined && input["summary"] === undefined)
    throw new ToolError("invalid_argument", "Polecenie add wymaga items, title albo summary.", 'Przykład: items=[{"kind":"done","text":"Dodano test"}].');
  const { outcome, meta } = applyEntries(input, context, frame);
  const text = outcome === null ? "zapisano tytuł i streszczenie" : addedText(outcome);
  return shapeOutput(input, text, { added: outcome?.added.length ?? 0, duplicates: outcome?.duplicates ?? 0, total: outcome?.total ?? readItems(frame.nativeDir).length, ...meta });
}

async function runShow(input: Input, context: ToolContext): Promise<ToolResult> {
  const frame = frameOf(input, context);
  const items = itemsInScope(frame);
  const meta = readMeta(frame.nativeDir);
  const kinds = Object.fromEntries(KINDS.map((kind) => [kind, items.filter((item) => item.kind === kind).length]));
  const head = "wpisy " + items.length + (items.length === 0 ? "" : ": " + counterText(kinds)) + (meta.title === undefined ? "" : " | " + meta.title);
  const lines = items.map((item, index) => index + 1 + " [" + item.kind + "] " + item.text + (item.ref === undefined ? "" : " [" + item.ref + "]"));
  return shapeOutput(input, [head, ...lines].join("\n"), { ...meta, items });
}

async function runRender(input: Input, context: ToolContext): Promise<ToolResult> {
  const frame = frameOf(input, context);
  applyEntries(input, context, frame);
  const report = await composeReport(context, frame);
  const markdown = renderMarkdown(report, frame.settings.REPORT_MAX_LINES);
  const file = context.session.write(REPORT_AREA + "/" + reportFileName(report, "md"), markdown);
  report.report_file = file;
  const data = report as unknown as Record<string, unknown>;
  const verbose = verbosityOf(input) === "verbose";
  const shown = verbose ? file : sessionRef(context.session.dir, file);
  if (input["unchanged_since"] === report.etag) return { text: "bez zmian etag=" + report.etag + "\nplik: " + shown, data };
  const summary = summaryText(report, frame.settings.RECENT_SHOWN, shown);
  return shapeOutput(input, verbose ? summary.split("\n").slice(0, 2).join("\n") + "\n" + markdown : summary, data);
}

async function runExport(input: Input, context: ToolContext): Promise<ToolResult> {
  const frame = frameOf(input, context);
  applyEntries(input, context, frame);
  const report = await composeReport(context, frame);
  const format = (typeof input["export_format"] === "string" ? input["export_format"] : frame.settings.REPORT_EXPORT_FORMAT) as ExportFormat;
  const outcome = await exportReport(context, report, format, frame.settings);
  report.report_file = outcome.path;
  const shown = verbosityOf(input) === "verbose" ? outcome.path : sessionRef(context.session.dir, outcome.path);
  const lines = [summaryText(report, 0).split("\n")[0] ?? "", "plik: " + shown + " (" + outcome.chars + " zn.)"];
  if (outcome.copy !== null) lines.push("kopia: " + outcome.copy);
  return shapeOutput(input, lines.join("\n"), { ...report, export: outcome });
}

async function runStats(input: Input, context: ToolContext): Promise<ToolResult> {
  const frame = frameOf(input, context);
  const events = scopeEvents(context, frame);
  const tasks = await readService<TasksReader, readonly TaskEntry[]>(context, "tasks", [], (service) => service.list());
  const stats = buildStats(events, collectMetrics(frame.directories, frame.startMs), itemsInScope(frame), tasks.connected ? countTasks(tasks.value) : null);
  const shown = verbosityOf(input) === "verbose" ? 0 : frame.settings.STATS_TOOLS_SHOWN;
  return shapeOutput(input, renderStats(stats, shown), stats as unknown as Record<string, unknown>);
}

async function runConfig(input: Input, context: ToolContext): Promise<ToolResult> {
  frameOf(input, context);
  const rows = maskedConfig(context.env, context.settings);
  return shapeOutput(input, renderConfig(rows, verbosityOf(input) === "verbose"), { variables: rows });
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String) : [];
}

function filterActivity(events: readonly ActivityEvent[], input: Input): ActivityEvent[] {
  const statuses = stringList(input["statuses"]);
  const tools = stringList(input["tools"]);
  return events.filter((event) => (statuses.length === 0 || statuses.some((status) => matchesStatus(event, status))) && (tools.length === 0 || tools.includes(event.tool)));
}

async function runActivity(input: Input, context: ToolContext): Promise<ToolResult> {
  const frame = frameOf(input, context);
  const requested = typeof input["limit"] === "number" ? input["limit"] : frame.settings.ACTIVITY_LIMIT_DEFAULT;
  const limit = Math.min(requested, frame.settings.ACTIVITY_LIMIT_MAX);
  const lowered = typeof input["limit"] === "number" && limit < requested ? " | limit " + requested + " obniżono do limitu Operatora " + limit : "";
  const matching = filterActivity(scopeEvents(context, frame), input);
  const older = typeof input["cursor"] === "string" ? beforeCursor(matching, input["cursor"]) : matching;
  if (older === null) throw new ToolError("invalid_argument", "Pole cursor nie pochodzi z wyniku polecenia activity.", "Kursor podaje pierwszy wiersz poprzedniej strony.");
  const page = older.slice(-limit).reverse();
  const oldest = page.at(-1);
  const next = older.length > page.length && oldest !== undefined ? cursorOf(oldest) : null;
  const head = "zdarzenia " + page.length + " z " + matching.length + (next === null ? "" : " | cursor=" + next) + lowered;
  return shapeOutput(input, [head, ...page.map(activityLine)].join("\n"), { total: matching.length, events: page, next_cursor: next, limit });
}

/**
 * Definicja narzędzia Report. Narzędzie grupuje polecenia składania i wydawania raportu sesji
 * (render, export), zarządzania wpisami ręcznymi (add, show) oraz odczytu statystyk, zdarzeń
 * dziennika i konfiguracji (stats, activity, config); poleceniem domyślnym jest render. Polecenia
 * zapisu utrwalają raport w obszarze sesji, a polecenia odczytu działają poza kolejką zadań.
 * Wywołanie zgłasza błąd, gdy Operator wyłączył narzędzie konfiguracją systemową.
 */
const report = defineCommandTool({
  name: "Report",
  title: "Raport sesji",
  description: DESCRIPTION,
  sideEffects: "write",
  defaultCommand: "render",
  shared: OUTPUT_PROPERTIES,
  commands: {
    render: {
      description: "zapisuje raport do pliku report.md w katalogu sesji i zwraca streszczenie",
      properties: {
        ...SCOPE_PROPERTIES,
        ...ENTRY_PROPERTIES,
        unchanged_since: { type: "string", minLength: 6, maxLength: 64, description: "Dla render: etag poprzedniego raportu; zgodny daje potwierdzenie braku zmian. Domyślnie brak." },
      },
      run: runRender,
    },
    add: { description: "dopisuje wpisy ręczne, tytuł i streszczenie", properties: ENTRY_PROPERTIES, run: runAdd },
    show: { description: "zwraca wpisy ręczne", sideEffects: "read", control: true, properties: SCOPE_PROPERTIES, run: runShow },
    stats: { description: "liczniki zdarzeń oraz czas i znaki na narzędzie", sideEffects: "read", control: true, properties: SCOPE_PROPERTIES, run: runStats },
    config: { description: "zmienne Operatora programu", sideEffects: "read", control: true, run: runConfig },
    activity: {
      description: "zdarzenia dziennika aktywności od najnowszego",
      sideEffects: "read",
      control: true,
      properties: {
        ...SCOPE_PROPERTIES,
        statuses: {
          type: "array",
          items: { type: "string", enum: ACTIVITY_STATUSES },
          maxItems: ACTIVITY_STATUSES.length,
          description: "Dla activity: stany zdarzeń do pokazania (ok, error, denied, rejected, running, stopped, lost; limit oznacza wynik ucięty, exited kod wyjścia różny od zera, unchanged wynik bez zmian od poprzedniego odczytu). Domyślnie wszystkie.",
        },
        tools: { type: "array", items: { type: "string", minLength: 1, maxLength: 64 }, maxItems: 30, description: "Dla activity: nazwy narzędzi (np. Read, Bash); najwyżej 30. Domyślnie wszystkie." },
        limit: { type: "integer", minimum: 1, maximum: 5000, description: "Dla activity: liczba ostatnich zdarzeń; wartość ponad limit Operatora (domyślnie 500) jest obniżana do limitu z notą w pierwszym wierszu. Domyślnie 50." },
        cursor: { type: "string", minLength: 3, maxLength: 80, description: "Dla activity: kursor starszych zdarzeń z pierwszego wiersza poprzedniej strony. Domyślnie brak." },
      },
      run: runActivity,
    },
    export: {
      description: "zapisuje raport do pliku md, html albo json w katalogu sesji",
      properties: {
        ...SCOPE_PROPERTIES,
        ...ENTRY_PROPERTIES,
        export_format: { type: "string", enum: EXPORT_FORMATS, description: "Dla export: postać pliku raportu (md, html albo json). Domyślnie wartość ustawiona przez Operatora (md)." },
      },
      run: runExport,
    },
  },
});

export { report };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
