// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł akcji raportu. Odpowiada za wykonanie akcji add, show, render, stats, config, activity
// i export oraz stron kursora; wspólny kontekst akcji niesie ustawienia, zegar i katalogi sesji.

import { existsSync, realpathSync, statSync, accessSync, constants } from "node:fs";
import { basename, dirname, join } from "node:path";
import { keyValue, markdown, panel, table, timeline, viewModel } from "../../view/index.ts";
import type { Severity, TimelineEntry } from "../../view/index.ts";
import { ToolError } from "../tool.ts";
import type { ToolContext, ToolResult } from "../tool.ts";
import { epoch, formatRow, iso, plural } from "./activity.ts";
import type { ActivityEvent, RowLayout } from "./activity.ts";
import { integerArgument, textArgument } from "./arguments.ts";
import { fileLink, linksNode, unchangedResult } from "./common.ts";
import type { FileLink } from "./common.ts";
import type { SessionSettings } from "./config.ts";
import { etag } from "./guard.ts";
import { ACTIVITY_VIEW, activityText, cleanStatuses, cleanTools, maskEvent, reportArgumentError, selectEvents } from "./report-activity.ts";
import { ReportLog, buildReport, cleanItems, collectEvents, collectItems, overflowLines, pageSections, renderItemsText, renderReportMarkdown, renderReportText, reportsDir } from "./report-build.ts";
import type { Kind, Report } from "./report-build.ts";
import { EXPORT_FORMATS, EXPORT_MIME, markMarkdown, renderHtml, renderJson } from "./report-export.ts";
import type { ExportFormat } from "./report-export.ts";
import { buildStats, configRows, renderConfigText, renderStatsText } from "./report-stats.ts";
import { SNAPSHOTS } from "./snapshots.ts";
import { tasksStatePath } from "./summary.ts";
import { atomicWrite, errorReason, readTasks, views } from "./taskfiles.ts";
import type { TaskRecord } from "./taskfiles.ts";

// --- Kontekst akcji ---
/** Dane wspólne akcji raportu: wejście, kontekst narzędzia, ustawienia, chwila i katalogi. */
interface ReportContext {
  input: Record<string, unknown>;
  ctx: ToolContext;
  settings: SessionSettings;
  nowMs: number;
  sessionDirs: string[];
  start: string;
  scope: string;
}

/** Nazwa pliku raportu Markdown. */
const REPORT_FILE = "report.md";
/** Nazwa narzędzia w prośbach o zgodę. */
const TOOL = "Report";

/** Układ wiersza dziennika z ustawień. */
function layoutOf(settings: SessionSettings): RowLayout {
  return { rowLimit: settings.ROW_LIMIT, statusWidth: settings.STATUS_WIDTH, toolWidth: settings.TOOL_WIDTH };
}

/** Granice migawek kursora z ustawień. */
function limitsOf(settings: SessionSettings): { ttlS: number; max: number } {
  return { ttlS: settings.CURSOR_TTL_S, max: settings.CURSOR_MAX };
}

/**
 * Prosi bramkę uprawnień o zgodę na zapis; odmowa albo pytanie bez rozstrzygnięcia to błąd
 * `permission`.
 */
async function requireWrite(context: ReportContext, target: string): Promise<void> {
  const decision = await context.ctx.permission({ tool: TOOL, sideEffects: "write", input: context.input, target });
  if (decision.behavior !== "allow") throw new ToolError("permission", "Write permission for Report action " + target + " was not granted" + (decision.reason ? ": " + decision.reason : "") + ".", "Grant the permission or use a read-only action (show, stats, config, activity).");
}

/** Odnośnik do pliku raportu sesji, gdy istnieje. */
function reportLink(context: ReportContext): FileLink[] {
  const link = fileLink(join(reportsDir(context.ctx.session.dir), REPORT_FILE), "session report", "text/markdown");
  return link === undefined ? [] : [link];
}

/** Składa wynik z tekstu, danych, odnośników i widoku z opcjonalnymi wierszami kontrolnymi. */
function result(view: ToolResult["view"], data: Record<string, unknown>, text: string, control: string[] = []): ToolResult {
  const body = control.length ? text + "\n" + control.join("\n") : text;
  return { view, data: control.length ? { ...data, control } : data, text: body };
}

// --- Zadania zakresu ---
/**
 * Zadania sesji zakresu (jeden plik magazynu na sesję) zmienione od `start` oraz nota o sesjach
 * pominiętych, bo plik był nieczytelny albo uszkodzony.
 */
function reportTasks(context: ReportContext): { tasks: TaskRecord[]; notes: string[] } {
  const found: TaskRecord[] = [];
  const skipped: string[] = [];
  for (const directory of context.sessionDirs) {
    const name = basename(directory);
    const path = tasksStatePath(name, context.settings, context.ctx.env);
    if (!existsSync(path)) continue;
    try {
      found.push(...views(readTasks(path)));
    } catch (failure) {
      skipped.push(name + " (" + (failure instanceof Error ? failure.message.replace(/\.$/, "") : String(failure)) + ")");
    }
  }
  const notes = skipped.length ? ["Skipped tasks of sessions: " + skipped.join(", ")] : [];
  return { tasks: found.filter((task) => String(task.updated_at ?? "") >= context.start), notes };
}

// --- Kopia w katalogu sesji ---
/**
 * Ścieżka kopii w katalogu `COPY_DIR`/`$DANACO_SESSION`: tylko gdy katalog istnieje, jest
 * zapisywalny, jego nazwa nie kończy się identyfikatorem innej sesji, a kopia nie jest plikiem
 * głównym.
 */
function sessionCopyPath(primary: string, context: ReportContext): string | undefined {
  const base = (context.settings.COPY_DIR ?? context.ctx.env.DANACO_SESSION ?? "").trim();
  if (base === "") return undefined;
  try {
    if (!statSync(base).isDirectory()) return undefined;
    accessSync(base, constants.W_OK | constants.X_OK);
  } catch {
    return undefined;
  }
  const tail = /([0-9a-f]{8})$/.exec(basename(base).toLowerCase());
  const short = context.ctx.session.id.toLowerCase().slice(0, 8);
  if (tail !== null && short !== "" && tail[1] !== short) return undefined;
  const path = join(base, basename(primary));
  try {
    if (existsSync(path) && realpathSync(path) === realpathSync(primary)) return undefined;
  } catch {
    return path;
  }
  return path;
}

/** Zapisuje kopię raportu w katalogu sesji; nieudany zapis daje wiersz ostrzeżenia. */
function writeSessionCopy(primary: string, content: string, context: ReportContext): string[] {
  const copy = sessionCopyPath(primary, context);
  if (copy === undefined) return [];
  try {
    atomicWrite(copy, content);
  } catch (failure) {
    return ["warn: report copy was not written (" + copy + "): " + errorReason(failure)];
  }
  return [];
}

// --- Akcje ---
/** Akcja add: dopisuje wpisy, zapisuje nagłówek i zwraca liczbę dopisanych oraz łączną. */
async function reportAdd(context: ReportContext): Promise<ToolResult> {
  const { input, settings } = context;
  const items = cleanItems(input.items, { perCall: settings.ITEMS_PER_CALL, textMax: settings.ITEM_TEXT_MAX, refMax: settings.ITEM_REF_MAX });
  const title = textArgument(input, "title", 1, settings.TITLE_MAX);
  const summary = textArgument(input, "summary", 1, settings.SUMMARY_MAX);
  await requireWrite(context, "add");
  const log = new ReportLog(reportsDir(context.ctx.session.dir));
  const added = log.add(items, context.nowMs);
  log.setMeta(title, summary);
  const total = log.items().length;
  const digest = "Added " + added + " report " + plural(added, "entry", "entries", "entries");
  const links = reportLink(context);
  const linkNode = linksNode(links);
  const view = { ...panel("Report", "OK " + added), children: [keyValue([{ key: "added", value: String(added) }, { key: "total", value: String(total) }]), ...(linkNode === undefined ? [] : [linkNode])] };
  return result(viewModel(view), { added, total, digest, links }, "OK " + added);
}

/** Akcja show: wpisy ręczne zakresu z nagłówkiem, pogrupowane wg rodzaju. */
function reportShow(context: ReportContext): ToolResult {
  const items = collectItems(context.sessionDirs, context.start);
  const meta = new ReportLog(reportsDir(context.ctx.session.dir)).meta();
  const text = renderItemsText(items, meta);
  const etagValue = etag(text, context.settings.ETAG_LEN);
  const unchanged = unchangedResult(context.input.unchanged_since, etagValue, "Report");
  if (unchanged !== undefined) return unchanged;
  const links = reportLink(context);
  const digest = items.length + " report " + plural(items.length, "entry", "entries", "entries");
  return result(viewModel({ ...panel("Report entries"), children: [markdown(text === "0" ? "_no entries_" : text)] }), { ...meta, items, total: items.length, etag: etagValue, digest, links }, text);
}

/** Akcja config: efektywne zmienne podsystemu i inne `DANACO_TOOLS_*` ze środowiska. */
function reportConfig(context: ReportContext, defaults: [string, string][]): ToolResult {
  const rows = configRows(context.ctx.env, defaults);
  const text = renderConfigText(rows);
  const digest = rows.length + " " + plural(rows.length, "zmienna", "zmienne", "zmiennych");
  const view = { ...table([{ key: "name", label: "Variable" }, { key: "value", label: "Value" }, { key: "source", label: "Source" }], rows.map((row) => [row.name, row.value, row.source])), title: "Configuration" };
  return result(viewModel(view), { config: rows, digest }, text);
}

/**
 * Akcja stats: liczniki zdarzeń, narzędzi, zadań i wpisów zakresu z notami o pominiętych sesjach.
 */
function reportStats(context: ReportContext): ToolResult {
  const { tasks, notes } = reportTasks(context);
  const stats = buildStats(collectEvents(context.sessionDirs, context.start), tasks, collectItems(context.sessionDirs, context.start), context.settings.STATS_TOOLS_SHOWN);
  let text = renderStatsText(stats);
  if (notes.length) {
    stats.notes = notes;
    text = [...(text === "0" ? [] : [text]), ...notes].join("\n");
  }
  const etagValue = etag(text, context.settings.ETAG_LEN);
  const unchanged = unchangedResult(context.input.unchanged_since, etagValue, "Report statistics");
  if (unchanged !== undefined) return unchanged;
  const events = Number(stats.events);
  const entries = ["events", "errors", "denied", "exited", "stopped", "unchanged", "elapsed_ms"].map((key) => ({ key, value: String(stats[key] ?? 0) }));
  return result(viewModel({ ...keyValue(entries), title: "Report statistics" }), { stats, etag: etagValue, digest: events + " " + plural(events, "event", "events", "events") }, text);
}

/**
 * Akcja render: składa raport, stronicuje nadwyżkę, zapisuje `report.md` przy scope=session i
 * autosave.
 */
async function reportRender(context: ReportContext): Promise<ToolResult> {
  const { settings } = context;
  const { tasks, notes } = reportTasks(context);
  const events = collectEvents(context.sessionDirs, context.start);
  const items = collectItems(context.sessionDirs, context.start);
  const meta = new ReportLog(reportsDir(context.ctx.session.dir)).meta();
  const maxLines = settings.REPORT_MAX_LINES;
  const report: Report = buildReport(events, tasks, items, meta, maxLines, settings.TARGETS_SHOWN, notes);
  const overflow = overflowLines(buildReport(events, tasks, items, meta, 0, settings.TARGETS_SHOWN, notes).sections, maxLines);
  const text = renderReportText(report);
  const etagValue = etag(text, settings.ETAG_LEN);
  const unchanged = unchangedResult(context.input.unchanged_since, etagValue, "Report");
  if (unchanged !== undefined) return unchanged;
  const nextCursor = overflow.length ? SNAPSHOTS.put(overflow, { view: "render" }, context.ctx.session.id, context.nowMs, limitsOf(settings)) : "";
  const markdownText = renderReportMarkdown(report, iso(context.nowMs));
  const data: Record<string, unknown> = { ...report, etag: etagValue };
  let control: string[] = [];
  if (context.scope === "session" && settings.REPORT_AUTOSAVE) {
    await requireWrite(context, "render");
    const path = join(reportsDir(context.ctx.session.dir), REPORT_FILE);
    const content = markMarkdown(markdownText);
    try {
      atomicWrite(path, content);
      data.report_file = path;
      control = writeSessionCopy(path, content, context);
    } catch (failure) {
      control = ["warn: report was not written: " + errorReason(failure)];
    }
  }
  const count = Object.values(report.sections).reduce((sum, lines) => sum + (lines?.length ?? 0), 0);
  data.digest = "Report: " + count + " " + plural(count, "item", "items", "items");
  if (nextCursor) data.next_cursor = nextCursor;
  data.links = reportLink(context);
  const output = String(context.input.format ?? "text") === "markdown" ? markdownText : text;
  return result(viewModel({ ...panel("Session report"), children: [markdown(markdownText)] }), data, output, control);
}

/**
 * Kolejna strona pozycji raportu ponad limit z migawki kursora (wielkość strony =
 * REPORT_MAX_LINES).
 */
function reportPage(context: ReportContext): ToolResult {
  const { settings } = context;
  const limits = limitsOf(settings);
  if (SNAPSHOTS.get(context.input.cursor, context.ctx.session.id, context.nowMs, limits).meta.view === ACTIVITY_VIEW)
    throw new ToolError("invalid_argument", "Cursor comes from action=activity.", 'Example: action="activity", cursor="<next_cursor>".');
  const page = SNAPSHOTS.page(context.input.cursor, settings.REPORT_MAX_LINES || 40, context.ctx.session.id, context.nowMs, limits);
  const sections = pageSections(page.items as [Kind, string][]);
  const text = renderReportText({ sections });
  const data: Record<string, unknown> = { sections, total: page.total, etag: etag(text, settings.ETAG_LEN), digest: "Report continuation: " + page.items.length + " " + plural(page.items.length, "item", "items", "items") };
  if (page.next) data.next_cursor = page.next;
  return result(viewModel({ ...panel("Session report (continued)"), children: [markdown(text)] }), data, text);
}

/** Pola action=activity: stany, narzędzia i liczba zdarzeń. */
function activityArguments(input: Record<string, unknown>, settings: SessionSettings): { statuses: string[]; tools: string[]; limit: number } {
  const statuses = cleanStatuses(input.statuses, settings.ACTIVITY_STATUSES_MAX);
  const tools = cleanTools(input.tools, settings.ACTIVITY_TOOLS_MAX);
  try {
    return { statuses, tools, limit: integerArgument(input.limit === undefined || input.limit === null ? {} : { limit: input.limit }, "limit", settings.ACTIVITY_LIMIT_DEFAULT, 1, settings.ACTIVITY_LIMIT_MAX) };
  } catch (failure) {
    throw reportArgumentError(failure instanceof Error ? failure.message : String(failure));
  }
}

/** Waga zdarzenia osi czasu według stanu. */
function severityOf(status: string): Severity {
  if (status === "error" || status === "exited") return "error";
  if (status === "denied" || status === "limit") return "warning";
  if (status === "ok") return "success";
  return "info";
}

/** Wynik akcji activity i jej stron: zdarzenia, oś czasu i tekst. */
function activityResult(context: ReportContext, shown: ActivityEvent[], total: number, nextCursor: string, digest: string): ToolResult {
  const layout = layoutOf(context.settings);
  const text = activityText(shown, total, layout);
  const etagValue = etag(text, context.settings.ETAG_LEN);
  const unchanged = unchangedResult(context.input.unchanged_since, etagValue, "Activity");
  if (unchanged !== undefined) return unchanged;
  const entries: TimelineEntry[] = shown.map((event) => ({ at: epoch(event.ts) ?? 0, label: formatRow(event, layout).split("\n")[0] ?? "", severity: severityOf(String(event.status ?? "ok")) }));
  const data: Record<string, unknown> = { events: shown, total, returned: shown.length, etag: etagValue, digest };
  if (nextCursor) data.next_cursor = nextCursor;
  return result(viewModel({ ...timeline(entries), title: "Activity log" }), data, text);
}

/** Akcja activity: ostatnie zdarzenia po filtrach; starsze trafiają na migawkę kursora. */
function reportActivity(context: ReportContext): ToolResult {
  const { statuses, tools, limit } = activityArguments(context.input, context.settings);
  const events = collectEvents(context.sessionDirs, context.start);
  const { shown, older } = selectEvents(events, statuses, tools, limit);
  const masked = shown.map((event) => maskEvent(event));
  const nextCursor = older.length ? SNAPSHOTS.put(older, { view: ACTIVITY_VIEW, total: events.length }, context.ctx.session.id, context.nowMs, limitsOf(context.settings)) : "";
  return activityResult(context, masked, events.length, nextCursor, masked.length + " log " + plural(masked.length, "event", "events", "events"));
}

/** Starsze zdarzenia dziennika z migawki `cursor` (strona = `limit`), w kolejności czasu. */
function reportActivityPage(context: ReportContext): ToolResult {
  const { limit } = activityArguments({ limit: context.input.limit }, context.settings);
  const limits = limitsOf(context.settings);
  const meta = SNAPSHOTS.get(context.input.cursor, context.ctx.session.id, context.nowMs, limits).meta;
  if (meta.view !== ACTIVITY_VIEW) throw new ToolError("invalid_argument", "Cursor comes from a report action other than activity.", 'Example: action="render", cursor="<next_cursor>".');
  const page = SNAPSHOTS.page(context.input.cursor, limit, context.ctx.session.id, context.nowMs, limits);
  const shown = (page.items as ActivityEvent[]).map((event) => maskEvent(event)).reverse();
  return activityResult(context, shown, Number(meta.total ?? shown.length), page.next, "Older log events: " + shown.length);
}

/**
 * Postać eksportu: pole wywołania albo zmienna REPORT_EXPORT_FORMAT (nieznana wartość zmiennej →
 * md).
 */
function exportFormat(input: Record<string, unknown>, settings: SessionSettings): ExportFormat {
  const value = input.export_format;
  if (value !== undefined && value !== null && !(EXPORT_FORMATS as readonly string[]).includes(String(value)))
    throw reportArgumentError("export_format accepts only the values: " + EXPORT_FORMATS.join(", ") + "; received " + JSON.stringify(value) + ".");
  if (typeof value === "string" && value !== "") return value as ExportFormat;
  return (EXPORT_FORMATS as readonly string[]).includes(settings.REPORT_EXPORT_FORMAT) ? (settings.REPORT_EXPORT_FORMAT as ExportFormat) : "md";
}

/** Akcja export: zapis `reports/report.<md|html|json>` (atomowo, nadpisuje) i odnośnik do pliku. */
async function reportExport(context: ReportContext): Promise<ToolResult> {
  const { settings } = context;
  const format = exportFormat(context.input, settings);
  const { tasks, notes } = reportTasks(context);
  const events = collectEvents(context.sessionDirs, context.start);
  const items = collectItems(context.sessionDirs, context.start);
  const meta = new ReportLog(reportsDir(context.ctx.session.dir)).meta();
  const report = buildReport(events, tasks, items, meta, settings.REPORT_MAX_LINES, settings.TARGETS_SHOWN, notes);
  const generated = iso(context.nowMs);
  const session = context.ctx.session.id;
  let content: string;
  if (format === "html") content = renderHtml(report, tasks, events, generated, session, settings.EXPORT_EVENTS_MAX, layoutOf(settings));
  else if (format === "json") content = renderJson(report, generated, session);
  else content = markMarkdown(renderReportMarkdown(report, generated));
  await requireWrite(context, "export");
  const path = join(reportsDir(context.ctx.session.dir), "report." + format);
  try {
    atomicWrite(path, content);
  } catch (failure) {
    throw new ToolError("internal", "Report export was not written: " + errorReason(failure) + ".");
  }
  const size = statSync(path).size;
  const control = format === "md" ? writeSessionCopy(path, content, context) : [];
  const confirm = "OK export " + path + " (" + size + " B)";
  const links = format === "md" ? reportLink(context) : [fileLink(path, "session report (" + format + ")", EXPORT_MIME[format])].filter((link): link is FileLink => link !== undefined);
  const view = { ...panel("Report export", confirm), children: [keyValue([{ key: "file", value: path }, { key: "format", value: format }, { key: "bytes", value: String(size) }])] };
  return result(viewModel(view), { export_file: path, export_format: format, export_bytes: size, digest: "Exported report (" + format + ", " + size + " B)", links }, confirm, control);
}

export { REPORT_FILE, reportAdd, reportShow, reportConfig, reportStats, reportRender, reportPage, reportActivity, reportActivityPage, reportExport, reportTasks, sessionCopyPath, writeSessionCopy, exportFormat };
export type { ReportContext };
