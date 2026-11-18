// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł narzędzia Report. Odpowiada za definicję narzędzia, odczyt akcji i zakresu, kontrolę
// pól właściwych jednej akcji, obsługę kursora oraz rozdział do akcji raportu.

import { dirname } from "node:path";
import { ToolError } from "../tool.ts";
import type { ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import { choiceArgument } from "./arguments.ts";
import { commonProperties } from "./common.ts";
import { TOOLS_SESSION, sessionSettings } from "./config.ts";
import type { SessionSettings } from "./config.ts";
import { ACTIVITY_ONLY_FIELDS, ACTIVITY_STATUSES, reportArgumentError } from "./report-activity.ts";
import { reportActivity, reportActivityPage, reportAdd, reportConfig, reportExport, reportPage, reportRender, reportShow, reportStats } from "./report-actions.ts";
import type { ReportContext } from "./report-actions.ts";
import { KINDS, SCOPES, scopeSessionDirs, scopeStart } from "./report-build.ts";
import { EXPORT_FORMATS } from "./report-export.ts";
import { memberName } from "../../config/index.ts";
import type { Member } from "../../config/index.ts";

// --- Akcje i opis ---
/** Akcje pierwotne raportu (komunikat przy braku `action`). */
const ACTIONS_BASE = ["add", "show", "render", "stats", "config"] as const;
/** Wszystkie akcje raportu. */
const ACTIONS = [...ACTIONS_BASE, "activity", "export"] as const;
/** Opis narzędzia dla modelu (wierne tłumaczenie treści pierwowzoru). */
const DESCRIPTION =
  "Builds the session report (done, problems, decisions, next) from the activity log, tasks and manual entries without the model.\n\n" +
  "# Instructions\n" +
  "- add appends items, title and summary; show returns manual entries; config returns DANACO_TOOLS_* variables; " +
  "render returns the report and with scope=session writes report.md in the session results directory (and in the session directory $DANACO_SESSION).\n" +
  "- stats returns event counters: errors (tool errors and limits), denied (refusals), exited (commands with a non-zero exit code), " +
  "stopped (stopped), unchanged (results without changes).\n" +
  "- activity lists activity log events (filters statuses, tools, limit; older events through cursor); " +
  "export writes the report to reports/report.<md|html|json> (export_format) and returns a link.\n" +
  "- Tasks come from the DANACO_TOOLS_SESSION_TASKS_DIR directory; with the default directory the report covers tasks of the current session " +
  "and events of all sessions in scope.\n\n" +
  "Do NOT copy the report by hand into the result or put confidential content into it. " +
  "Do NOT use it to manage tasks; TaskUpdate serves that purpose.\n\n" +
  'Example: action "add", items [{"kind": "done", "text": "Tests pass"}].';

// --- Konfiguracja wypisywana przez akcję config ---
/**
 * Zmienne grupy TOOLS_SESSION z wartościami domyślnymi w zapisie środowiska (1/0 dla
 * przełączników).
 */
function configDefaults(): [string, string][] {
  const rows: [string, string][] = [[TOOLS_SESSION.head, "1"]];
  for (const [key, member] of Object.entries(TOOLS_SESSION.members) as [string, Member][]) {
    const name = memberName(TOOLS_SESSION.group, key);
    if (member.kind === "boolean") rows.push([name, member.fallback ? "1" : "0"]);
    else if (member.kind === "number") rows.push([name, String(member.fallback)]);
    else if (member.kind === "string") rows.push([name, member.fallback]);
    else if (member.kind === "list") rows.push([name, member.fallback.join(",")]);
    else rows.push([name, ""]);
  }
  return rows;
}

// --- Kontrola pól i rozdział ---
/**
 * Pola `statuses`, `tools`, `limit` dotyczą wyłącznie action=activity, a `export_format` wyłącznie
 * action=export.
 */
function checkScopeOfFields(input: Record<string, unknown>, action: string): void {
  if (action !== "activity") for (const name of ACTIVITY_ONLY_FIELDS) if (input[name] !== undefined && input[name] !== null) throw reportArgumentError(name + " applies to action=activity.");
  if (action !== "export" && input.export_format !== undefined && input.export_format !== null) throw reportArgumentError("export_format applies to action=export.");
}

/** Odczyt akcji: brak daje komunikat z pięcioma pierwotnymi wartościami, nieznana z pełną listą. */
function parseAction(input: Record<string, unknown>): string {
  if (input.action === undefined || input.action === null || input.action === "") choiceArgument(input, "action", ACTIONS_BASE, "", false);
  return choiceArgument(input, "action", ACTIONS, "", false);
}

/** Korzeń katalogów wyników: zmienna RESULTS_DIR albo katalog nadrzędny katalogu sesji. */
function resultsRoot(settings: SessionSettings, sessionDir: string): string {
  return settings.RESULTS_DIR !== undefined && settings.RESULTS_DIR !== "" ? settings.RESULTS_DIR : dirname(sessionDir);
}

/** Wykonanie narzędzia Report. */
async function runReport(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const settings = sessionSettings(ctx.env);
  if (!settings.REPORT_ENABLED) throw new ToolError("disabled", "Report is disabled (DANACO_TOOLS_SESSION_REPORT_ENABLED=0).");
  const action = parseAction(input);
  const scope = choiceArgument(input, "scope", SCOPES, "session");
  checkScopeOfFields(input, action);
  const nowMs = ctx.clock.now();
  const base: ReportContext = { input, ctx, settings, nowMs, sessionDirs: [ctx.session.dir], start: "", scope };
  if (input.cursor !== undefined && input.cursor !== null && input.cursor !== "") {
    if (action !== "render" && action !== "activity") throw new ToolError("invalid_argument", "Field cursor applies only to action=render.", 'Example: action="render", cursor="<next_cursor>".');
    return action === "render" ? reportPage(base) : reportActivityPage(base);
  }
  if (action === "add") return reportAdd(base);
  if (action === "config") return reportConfig(base, configDefaults());
  const start = scopeStart(scope, typeof input.since === "string" ? input.since : "", nowMs);
  const context: ReportContext = { ...base, start, sessionDirs: scopeSessionDirs(scope, ctx.session.dir, resultsRoot(settings, ctx.session.dir)) };
  if (action === "show") return reportShow(context);
  if (action === "activity") return reportActivity(context);
  if (action === "export") return reportExport(context);
  if (action === "render") return reportRender(context);
  return reportStats(context);
}

/** Definicja narzędzia Report. */
const REPORT_TOOL: ToolDefinition = {
  name: "Report",
  title: "Session report",
  description: DESCRIPTION,
  inputSchema: {
    type: "object",
    properties: {
      action: { type: "string", enum: ACTIONS, description: "Report operation: add, show, render, stats, config, activity (log events) or export (file in reports/ with a link). Required." },
      title: { type: "string", description: "Report title saved by add (up to DANACO_TOOLS_SESSION_TITLE_MAX characters). Default unchanged." },
      summary: { type: "string", description: "Report summary saved by add (up to DANACO_TOOLS_SESSION_SUMMARY_MAX characters). Default unchanged." },
      items: {
        type: "array",
        items: { type: "object", additionalProperties: false, properties: { kind: { type: "string", enum: KINDS }, text: { type: "string" }, ref: { type: "string" } }, required: ["kind", "text"] },
        description: "Entries for add {kind: done, problem, decision or next; text; optional ref}. Default none.",
      },
      scope: { type: "string", enum: SCOPES, description: "Data scope: session, today or all. Default session." },
      since: { type: "string", description: "Lower UTC time bound as YYYY-MM-DD or YYYY-MM-DDTHH:MM:SSZ. Default none." },
      statuses: { type: "array", items: { type: "string" }, description: "For activity: log states to show (" + ACTIVITY_STATUSES.join(", ") + "); at most DANACO_TOOLS_SESSION_ACTIVITY_STATUSES_MAX. Default all." },
      tools: { type: "array", items: { type: "string" }, description: "For activity: tool names (e.g. Read, Bash); at most DANACO_TOOLS_SESSION_ACTIVITY_TOOLS_MAX. Default all." },
      limit: { type: "integer", description: "For activity: number of latest events, 1 to DANACO_TOOLS_SESSION_ACTIVITY_LIMIT_MAX. Default DANACO_TOOLS_SESSION_ACTIVITY_LIMIT_DEFAULT." },
      export_format: { type: "string", enum: EXPORT_FORMATS, description: "For export: report file form (md, html or json). Default DANACO_TOOLS_SESSION_REPORT_EXPORT_FORMAT (md)." },
      cursor: { type: "string", description: "Cursor of the next page for render or activity. Default none." },
      ...commonProperties(),
    },
    required: ["action"],
    additionalProperties: false,
  },
  sideEffects: "write",
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  run: runReport,
};

export { ACTIONS, ACTIONS_BASE, REPORT_TOOL, configDefaults, checkScopeOfFields, parseAction, runReport };
