// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł eksportu raportu. Odpowiada za postać plikową raportu: Markdown z oznaczeniem, jeden plik
// HTML bez skryptów i zasobów zewnętrznych oraz kopertę JSON akcji render.

import type { ActivityEvent, RowLayout } from "./activity.ts";
import { formatRow } from "./activity.ts";
import { mask } from "./guard.ts";
import { KINDS, SECTION_TITLES } from "./report-build.ts";
import type { Report } from "./report-build.ts";
import type { TaskRecord } from "./taskfiles.ts";

// --- Oznaczenie, style i stałe eksportu ---
/** Oznaczenie PEŁNE modelu i środowiska zapisywane w plikach raportu. */
const MARK_FULL = "Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official";
/** Postacie pliku eksportu. */
const EXPORT_FORMATS = ["md", "html", "json"] as const;
/** Postać eksportu. */
type ExportFormat = (typeof EXPORT_FORMATS)[number];
/** Arkusz stylów osadzony w pliku HTML (bez zasobów zewnętrznych). */
const EXPORT_STYLE =
  "body{font:14px/1.5 sans-serif;max-width:60em;margin:2em auto;padding:0 1em}" +
  "table{border-collapse:collapse}td,th{border:1px solid #999;padding:.2em .6em;text-align:left}" +
  "pre{background:#f4f4f4;padding:.6em;overflow:auto}footer{color:#555;margin-top:2em}";
/** Postęp zadania w tabeli HTML według statusu; inne statusy dają `0%`. */
const TASK_PROGRESS: Record<string, string> = { completed: "100%", in_progress: "in progress", cancelled: "—" };
/** Typy MIME plików eksportu. */
const EXPORT_MIME: Record<ExportFormat, string> = { md: "text/markdown", html: "text/html", json: "application/json" };

// --- Markdown z oznaczeniem ---
/**
 * Raport do pliku: pierwszy wiersz z komentarzem oznaczenia i stopka `Zapisał …`; idempotentnie.
 */
function markMarkdown(markdown: string): string {
  if (markdown.includes(MARK_FULL)) return markdown;
  return "<!-- " + MARK_FULL + " -->\n" + markdown.replace(/\n+$/, "") + "\n\nSaved by " + MARK_FULL + ".\n";
}

// --- HTML ---
/** Treść po maskowaniu i ucieczce znaków HTML (także cudzysłowów). */
function escapeHtml(text: unknown): string {
  return mask(String(text)).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
}

/** Wiersze tabeli zadań [numer, status, temat, postęp, termin] wg numeru zadania. */
function taskRows(tasks: TaskRecord[]): string[][] {
  const ordered = [...tasks].sort((left, right) => {
    const a = String(left.id ?? "");
    const b = String(right.id ?? "");
    return a.length - b.length || a.localeCompare(b);
  });
  return ordered.map((task) => [String(task.id ?? ""), String(task.status ?? ""), String(task.subject ?? ""), TASK_PROGRESS[String(task.status ?? "")] ?? "0%", String(task.due || "—")]);
}

/**
 * Jeden plik HTML bez skryptów i zasobów zewnętrznych; każda treść przechodzi przez maskowanie i
 * ucieczkę.
 */
function renderHtml(report: Report, tasks: TaskRecord[], events: ActivityEvent[], generated: string, session: string, eventsMax: number, layout: RowLayout): string {
  const title = report.title || "Session report";
  const parts = ["<!DOCTYPE html>", '<html lang="en"><head><meta charset="utf-8">', "<title>" + escapeHtml(title) + "</title>", "<style>" + EXPORT_STYLE + "</style></head><body>", "<h1>" + escapeHtml(title) + "</h1>"];
  if (report.summary) parts.push("<p>" + escapeHtml(report.summary) + "</p>");
  for (const kind of KINDS) {
    const lines = report.sections[kind] ?? [];
    parts.push("<h2>" + SECTION_TITLES[kind] + "</h2>");
    parts.push(lines.length ? "<ul>" + lines.map((line) => "<li>" + escapeHtml(line) + "</li>").join("") + "</ul>" : "<p>None.</p>");
  }
  parts.push("<h2>Tasks</h2>");
  const rows = taskRows(tasks);
  if (rows.length) {
    const head = ["Number", "Status", "Subject", "Progress", "Due"].map((name) => "<th>" + name + "</th>").join("");
    const body = rows.map((row) => "<tr>" + row.map((cell) => "<td>" + escapeHtml(cell) + "</td>").join("") + "</tr>").join("");
    parts.push("<table><tr>" + head + "</tr>" + body + "</table>");
  } else parts.push("<p>None.</p>");
  parts.push("<h2>Recent events</h2>");
  const recent = events.slice(Math.max(0, events.length - eventsMax));
  parts.push(recent.length ? "<pre>" + escapeHtml(recent.map((event) => formatRow(event, layout)).join("\n")) + "</pre>" : "<p>None.</p>");
  parts.push("<footer>Generated " + escapeHtml(generated) + "; session " + escapeHtml(session) + ".</footer></body></html>");
  return parts.join("\n") + "\n";
}

// --- JSON ---
/**
 * Koperta `render` jako JSON: ok, sekcje, tytuł, streszczenie, źródła, `generated_at` i `session`.
 */
function renderJson(report: Report, generated: string, session: string): string {
  return JSON.stringify({ ok: true, ...report, generated_at: generated, session }, null, 1) + "\n";
}

export { MARK_FULL, EXPORT_FORMATS, EXPORT_MIME, TASK_PROGRESS, markMarkdown, escapeHtml, taskRows, renderHtml, renderJson };
export type { ExportFormat };
