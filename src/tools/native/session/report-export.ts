// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { ToolError } from "../core/index.ts";
import type { ToolContext } from "../core/index.ts";
import { SECTION_KEYS, SECTION_TITLES, capLines, renderMarkdown } from "./report-build.ts";
import type { Report } from "./report-build.ts";
import { REPORT_AREA } from "./report-store.ts";
import type { ExportFormat, SessionSettings } from "./settings.ts";

interface ExportOutcome {
  path: string;
  chars: number;
  copy: string | null;
}

const HTML_ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };

function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (character) => HTML_ESCAPES[character] ?? character);
}

/** Raport jako samodzielny dokument HTML bez zasobów zewnętrznych. */
function renderHtml(report: Report, maxLines: number): string {
  const body: string[] = ["<h1>" + escapeHtml(report.title) + "</h1>"];
  if (report.summary !== "") body.push("<p>" + escapeHtml(report.summary) + "</p>");
  for (const key of SECTION_KEYS) {
    const lines = report.sections[key];
    if (lines.length === 0) continue;
    const rows = capLines(lines, maxLines).map((line) => "<li>" + escapeHtml(line) + "</li>");
    body.push("<h2>" + escapeHtml(SECTION_TITLES[key]) + " (" + lines.length + ")</h2>", "<ul>", ...rows, "</ul>");
  }
  body.push("<footer>Sesja " + escapeHtml(report.session) + ", zakres " + report.scope + ", wygenerowano " + report.generated + "</footer>");
  return ['<!doctype html>', '<html lang="pl">', "<head>", '<meta charset="utf-8">', "<title>" + escapeHtml(report.title) + "</title>", "</head>", "<body>", ...body, "</body>", "</html>", ""].join("\n");
}

/** Treść raportu w wybranej postaci pliku. */
function renderExport(report: Report, format: ExportFormat, maxLines: number): string {
  if (format === "html") return renderHtml(report, maxLines);
  if (format === "json") return JSON.stringify(report, null, 2) + "\n";
  return renderMarkdown(report, maxLines);
}

/** Nazwa pliku raportu; zakres inny niż `session` jest częścią nazwy. */
function reportFileName(report: Report, format: ExportFormat): string {
  return (report.scope === "session" ? "report" : "report-" + report.scope) + "." + format;
}

/** Zapisuje kopię raportu w katalogu Operatora poza katalogiem sesji; wymaga zgody bramki uprawnień. */
async function writeCopy(context: ToolContext, directory: string, name: string, content: string): Promise<string> {
  if (!isAbsolute(directory)) throw new ToolError("invalid_setting", "Katalog eksportu Operatora musi być ścieżką bezwzględną.");
  const target = context.guard.check("write", join(directory, name));
  const decision = await context.permission({ tool: context.call.tool, sideEffects: "write", input: { action: "export" }, target });
  if (decision.behavior !== "allow") throw new ToolError("permission_denied", "Brak zgody na zapis raportu poza katalogiem sesji: " + target + ".", decision.reason ?? "");
  mkdirSync(directory, { recursive: true });
  const temporary = target + "." + process.pid + ".tmp";
  writeFileSync(temporary, content, { mode: 0o640 });
  renameSync(temporary, target);
  context.audit({ event: "report_export", target });
  return target;
}

/** Zapisuje raport w katalogu sesji, a przy ustawionym katalogu eksportu także jego kopię poza sesją. */
async function exportReport(context: ToolContext, report: Report, format: ExportFormat, settings: SessionSettings): Promise<ExportOutcome> {
  const content = renderExport(report, format, settings.REPORT_MAX_LINES);
  const path = context.session.write(REPORT_AREA + "/" + reportFileName(report, format), content);
  const copy = settings.EXPORT_DIR === "" ? null : await writeCopy(context, settings.EXPORT_DIR, "report-" + report.session + "." + format, content);
  return { path, chars: content.length, copy };
}

export { renderHtml, renderExport, reportFileName, exportReport };
export type { ExportOutcome };
