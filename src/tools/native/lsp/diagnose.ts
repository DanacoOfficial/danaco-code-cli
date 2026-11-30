// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: lsp/diagnose (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł wyznacza diagnostykę plików: dla jednego pliku odczytuje problemy z serwera
//   języka, a przy jego braku z kontroli składni warstwy bezpieczeństwa, dla wielu plików łączy wyniki
//   bez powtórzeń, sortuje je według wagi i składa raport z licznikami. Moduł wskazuje także pliki
//   zmienione w sesji na podstawie dziennika operacji warstwy bezpieczeństwa.
// Zależności: funkcja systemu plików, typ błędu narzędzia i typ kontekstu z sektora rdzenia, kontrola
//   składni i dziennik operacji z sektora bezpieczeństwa oraz rozpoznawanie języka, formatowanie i
//   typy robocze z modułów languages i workbench.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync } from "node:fs";
import { ToolError } from "../core/index.ts";
import type { ToolContext } from "../core/index.ts";
import { checkSyntax, contextRunner, openSafety } from "../safety/index.ts";
import { languageFor, projectRoot } from "./languages.ts";
import { clip, displayPath } from "./workbench.ts";
import type { RawRange, Report, Workbench } from "./workbench.ts";

/** Waga problemu diagnostycznego: błąd, ostrzeżenie, informacja albo wskazówka. */
type Severity = "error" | "warning" | "info" | "hint";

/** Pojedynczy problem diagnostyczny: położenie w pliku, waga, treść komunikatu, kod oraz źródło. */
interface Diagnostic {
  path: string;
  line: number;
  column: number;
  severity: Severity;
  message: string;
  code: string;
  source: string;
}

/** Diagnostyka jednego pliku: ścieżka, źródło wyniku oraz lista ustaleń. */
interface FileDiagnostics {
  path: string;
  /** Źródło wyniku: nazwa serwera języka albo `syntax` (kontrola składni warstwy bezpieczeństwa). */
  analysis: string;
  items: Diagnostic[];
}

/** Wagi ustaleń diagnostyki w kolejności od najwyższej do najniższej. */
const SEVERITIES: readonly Severity[] = ["error", "warning", "info", "hint"];
const SEVERITY_MARKS: Readonly<Record<Severity, string>> = { error: "E", warning: "W", info: "I", hint: "H" };
const SEVERITY_LABELS: Readonly<Record<Severity, string>> = { error: "błędy", warning: "ostrzeżenia", info: "informacje", hint: "wskazówki" };

function fromServer(path: string, raw: unknown, server: string): Diagnostic | null {
  const item = raw as { range?: RawRange; severity?: number; message?: string; code?: string | number; source?: string };
  if (item.range === undefined || typeof item.message !== "string") return null;
  return {
    path,
    line: item.range.start.line + 1,
    column: item.range.start.character + 1,
    severity: SEVERITIES[(item.severity ?? 1) - 1] ?? "error",
    message: item.message.replace(/\s+/g, " ").trim(),
    code: item.code === undefined ? "" : String(item.code),
    source: item.source ?? server,
  };
}

/** Diagnostyka jednego pliku: serwer języka, a bez niego kontrola składni; `text` zastępuje treść z dysku (kontrola przed zapisem). */
async function fileDiagnostics(bench: Workbench, path: string, text?: string, root?: string): Promise<FileDiagnostics> {
  const content = text ?? bench.requireText(path);
  const language = languageFor(path);
  const served = language === null ? null : await bench.withServer(language, root ?? projectRoot(path), async (client) => {
    bench.open(client, path, content);
    const raw = await client.diagnostics(path, bench.remainingMs(), bench.context.signal);
    if (raw === null) throw new ToolError("lsp_timeout", "brak diagnostyki w limicie czasu");
    return { raw, server: client.name };
  });
  if (served !== null) return { path, analysis: served.server, items: served.raw.map((item) => fromServer(path, item, served.server)).filter((item): item is Diagnostic => item !== null) };
  const problems = await checkSyntax(path, content, contextRunner(bench.context));
  return { path, analysis: "syntax", items: problems.map((problem) => ({ path, line: problem.line, column: problem.column, severity: "error", message: problem.message, code: "", source: problem.checker })) };
}

/** Pliki zmienione w sesji według dziennika operacji warstwy bezpieczeństwa (bez usuniętych). */
function changedFiles(context: ToolContext): string[] {
  const paths = new Set<string>();
  for (const record of openSafety(context).changes.list()) {
    if (record.state !== "committed") continue;
    for (const file of record.files) if (file.action !== "delete" && existsSync(file.path)) paths.add(file.path);
  }
  return [...paths].sort();
}

/**
 * Usuwa powtórzenia z listy problemów i porządkuje je według wagi, a następnie według ścieżki i wiersza.
 *
 * @param items Lista problemów diagnostycznych do uporządkowania.
 * @returns Lista problemów bez powtórzeń, posortowana malejąco według wagi.
 */
function sortDiagnostics(items: readonly Diagnostic[]): Diagnostic[] {
  const seen = new Set<string>();
  const unique = items.filter((item) => {
    const key = [item.path, item.line, item.column, item.message].join("\u0000");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return unique.sort((left, right) => SEVERITIES.indexOf(left.severity) - SEVERITIES.indexOf(right.severity) || (left.path === right.path ? left.line - right.line : left.path < right.path ? -1 : 1));
}

function countsOf(items: readonly Diagnostic[]): Record<Severity, number> {
  const counts: Record<Severity, number> = { error: 0, warning: 0, info: 0, hint: 0 };
  for (const item of items) counts[item.severity] += 1;
  return counts;
}

/** Diagnostyka wielu plików: bez powtórzeń, posortowana według wagi, z licznikami w pierwszym wierszu. */
async function diagnostics(bench: Workbench, paths: readonly string[], minimum: Severity, root: string, limit: number): Promise<Report> {
  const perFile: FileDiagnostics[] = [];
  for (const path of paths) {
    if (bench.context.signal.aborted) break;
    perFile.push(await fileDiagnostics(bench, path, undefined, root));
    if (paths.length > 5) bench.context.emit("diagnostyka: " + String(perFile.length) + "/" + String(paths.length));
  }
  const allowed = SEVERITIES.slice(0, SEVERITIES.indexOf(minimum) + 1);
  const items = sortDiagnostics(perFile.flatMap((file) => file.items)).filter((item) => allowed.includes(item.severity));
  const counts = countsOf(items);
  const analysis = [...new Set(perFile.map((file) => file.analysis))].join(", ");
  const notes = bench.notes.length === 0 ? "" : "; " + [...new Set(bench.notes)].join("; ");
  const split = allowed.filter((severity) => counts[severity] > 0).map((severity) => SEVERITY_LABELS[severity] + " " + String(counts[severity])).join(", ");
  const shown = items.slice(0, limit);
  const more = items.length > shown.length ? ["… +" + String(items.length - shown.length)] : [];
  const brief = perFile.filter((file) => file.items.length > 0).map((file) => {
    const own = countsOf(file.items.filter((item) => allowed.includes(item.severity)));
    return displayPath(file.path, root) + " " + allowed.filter((severity) => own[severity] > 0).map((severity) => SEVERITY_MARKS[severity] + String(own[severity])).join(" ");
  });
  return {
    summary: "diagnostyka: " + (items.length === 0 ? "brak problemów" : split) + " w " + String(perFile.length) + " plikach (" + analysis + notes + ")" + bench.inPlace(root),
    body: [...shown.map((item) => SEVERITY_MARKS[item.severity] + " " + displayPath(item.path, root) + ":" + String(item.line) + ":" + String(item.column) + " " + clip(item.message, 200) + (item.code === "" ? "" : " [" + item.code + "]")), ...more],
    brief,
    data: { analysis, root, count: items.length, counts, files: perFile.map((file) => ({ path: file.path, analysis: file.analysis, count: file.items.length })), items: shown },
  };
}

export { SEVERITIES, fileDiagnostics, changedFiles, diagnostics, sortDiagnostics };
export type { Severity, Diagnostic, FileDiagnostics };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
