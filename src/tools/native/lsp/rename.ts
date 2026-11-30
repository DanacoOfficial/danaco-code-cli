// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: lsp/rename (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł buduje plan zmiany nazwy symbolu bez zapisu plików: korzysta z serwera
//   języka przez żądanie zmiany nazwy, a przy jego braku zamienia identyfikator w kodzie na podstawie
//   analizy lokalnej. Plan obejmuje zmiany według plików, kolizje z istniejącymi definicjami o nowej
//   nazwie oraz odwołania pozostające poza zmianami, a moduł składa z planu raport do prezentacji.
// Zależności: konwersja adresu pliku, typ błędu narzędzia z sektora rdzenia, wyszukiwanie wystąpień,
//   formatowanie odwołań i typy raportu z sektora bezpieczeństwa oraz rozpoznawanie języka i typy
//   robocze z modułów languages i workbench.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { fileURLToPath } from "node:url";
import { ToolError } from "../core/index.ts";
import { findOccurrences, formatReferences, languageOf, lineStarts } from "../safety/index.ts";
import type { Reference, ReferenceCategory, ReferenceReport } from "../safety/index.ts";
import { languageFor } from "./languages.ts";
import { describeSymbol, displayPath, lspPosition } from "./workbench.ts";
import type { RawRange, Report, Target, Workbench } from "./workbench.ts";

/** Typ dotyczy: zamiana fragmentu tekstu; wiersze i kolumny liczone od 1, koniec wyłączny. */
interface TextEdit {
  line: number;
  column: number;
  end_line: number;
  end_column: number;
  new_text: string;
}

/** Typ dotyczy: zbiór zmian tekstu w jednym pliku: ścieżka pliku oraz lista zamian fragmentów. */
interface FileEdits {
  path: string;
  edits: TextEdit[];
}

/** Plan zmiany nazwy symbolu: zmiany według plików, kolizje nazw i odwołania, których zmiana nie obejmuje. Niczego nie zapisuje. */
interface RenamePlan {
  symbol: string;
  new_name: string;
  analysis: string;
  root: string;
  files: FileEdits[];
  total: number;
  /** Definicje o nowej nazwie istniejące przed zmianą. */
  conflicts: string[];
  /** Pole dotyczy: odwołania do starej nazwy poza zmianami: komentarze, napisy, dokumentacja, konfiguracja, nazwy plików. */
  leftovers: ReferenceReport;
}

const NAME_PATTERN = /^[A-Za-z_$][\w$]*$/;
const SCAN_MAX = 20000;

interface RawEdit {
  range?: RawRange;
  newText?: string;
}

interface RawWorkspaceEdit {
  changes?: Record<string, RawEdit[]>;
  documentChanges?: Array<{ textDocument?: { uri?: string }; edits?: RawEdit[] }>;
}

function toEdit(raw: RawEdit): TextEdit | null {
  if (raw.range === undefined || typeof raw.newText !== "string") return null;
  return { line: raw.range.start.line + 1, column: raw.range.start.character + 1, end_line: raw.range.end.line + 1, end_column: raw.range.end.character + 1, new_text: raw.newText };
}

function sortEdits(files: Map<string, TextEdit[]>): FileEdits[] {
  return [...files.entries()]
    .filter(([, edits]) => edits.length > 0)
    .sort(([left], [right]) => (left < right ? -1 : 1))
    .map(([path, edits]) => ({ path, edits: edits.sort((left, right) => left.line - right.line || left.column - right.column) }));
}

/** Sprowadza `WorkspaceEdit` serwera do zmian według plików. */
function fromWorkspaceEdit(bench: Workbench, raw: RawWorkspaceEdit | null): FileEdits[] {
  const files = new Map<string, TextEdit[]>();
  const add = (uri: string | undefined, edits: readonly RawEdit[] | undefined): void => {
    if (uri === undefined || !uri.startsWith("file:") || edits === undefined) return;
    const path = fileURLToPath(uri);
    files.set(path, [...(files.get(path) ?? []), ...edits.map(toEdit).filter((edit): edit is TextEdit => edit !== null)]);
  };
  for (const [uri, edits] of Object.entries(raw?.changes ?? {})) add(uri, edits);
  for (const change of raw?.documentChanges ?? []) add(change.textDocument?.uri, change.edits);
  return sortEdits(files);
}

/** Funkcja dotyczy: zmiany z analizy lokalnej: całe identyfikatory w kodzie plików źródłowych, bez komentarzy i napisów. */
function localEdits(bench: Workbench, scan: ReferenceReport, name: string, newName: string): FileEdits[] {
  const files = new Map<string, TextEdit[]>();
  for (const path of new Set(scan.references.filter((reference) => reference.line > 0 && languageFor(reference.path) !== null).map((reference) => reference.path))) {
    const text = bench.text(path);
    if (text === null) continue;
    const starts = lineStarts(text);
    const edits = findOccurrences(text, name, languageOf(path), true)
      .filter((hit) => hit.region === "code")
      .map((hit) => {
        const column = hit.offset - (starts[hit.line - 1] ?? 0) + 1;
        return { line: hit.line, column, end_line: hit.line, end_column: column + name.length, new_text: newName };
      });
    files.set(path, edits);
  }
  return sortEdits(files);
}

function leftoversOf(scan: ReferenceReport, files: readonly FileEdits[]): ReferenceReport {
  const covered = new Set(files.flatMap((file) => file.edits.map((edit) => file.path + ":" + String(edit.line))));
  const references = scan.references.filter((reference: Reference) => !covered.has(reference.path + ":" + String(reference.line)));
  const counts: Record<ReferenceCategory, number> = { code: 0, import: 0, config: 0, docs: 0, test: 0, filename: 0 };
  for (const reference of references) counts[reference.category] += 1;
  return { name: scan.name, references, counts, total: references.length, truncated: scan.truncated, filesScanned: scan.filesScanned };
}

/** Buduje plan zmiany nazwy: serwer języka (`textDocument/rename`), a bez niego zamiana identyfikatora w kodzie. */
async function planRename(bench: Workbench, target: Target, newName: string): Promise<RenamePlan> {
  if (!NAME_PATTERN.test(newName)) throw new ToolError("invalid_argument", "new_name: „" + newName + "” nie jest poprawnym identyfikatorem.");
  if (target.word === "") throw new ToolError("symbol_not_found", "Pod wskazaną pozycją nie ma identyfikatora.", "Podaj symbol albo dokładne line i column.");
  if (target.word === newName) throw new ToolError("invalid_argument", "new_name: nowa nazwa jest taka sama jak obecna.");
  const served = await bench.withServer(target.language, target.root, async (client) => {
    bench.open(client, target.path);
    await bench.openCandidates(client, target);
    const raw = (await bench.ask(client, "textDocument/rename", { ...lspPosition(target), newName })) as RawWorkspaceEdit | null;
    return { files: fromWorkspaceEdit(bench, raw), server: client.name };
  });
  const scan = await bench.scan(target.word, target.root, SCAN_MAX);
  const usable = served !== null && served.files.length > 0;
  const files = usable ? served.files : localEdits(bench, scan, target.word, newName);
  const conflicts = (await bench.index(target.root)).symbols.filter((symbol) => symbol.name === newName).slice(0, 8).map((symbol) => describeSymbol(symbol, target.root));
  return { symbol: target.word, new_name: newName, analysis: usable ? served.server : "text", root: target.root, files, total: files.reduce((sum, file) => sum + file.edits.length, 0), conflicts, leftovers: leftoversOf(scan, files) };
}

/**
 * Składa raport prezentacyjny z planu zmiany nazwy: wiersz podsumowania, listę plików ze zmianami,
 * ostrzeżenie o kolizji nazw oraz odwołania pozostające poza zmianami. Raport nie zapisuje plików.
 *
 * @param plan Plan zmiany nazwy wyznaczony funkcją budującą plan.
 * @param bench Kontekst roboczy wywołania dostarczający uwag i zapisu korzenia w podsumowaniu.
 * @param limit Najwyższa liczba plików prezentowanych w treści raportu.
 * @returns Raport z podsumowaniem, treścią, treścią skróconą i danymi strukturalnymi planu.
 */
function renameReport(plan: RenamePlan, bench: Workbench, limit: number): Report {
  const notes = bench.notes.length === 0 ? "" : "; " + bench.notes.join("; ");
  const shown = plan.files.slice(0, limit);
  const fileLines = shown.map((file) => displayPath(file.path, plan.root) + " [" + String(file.edits.length) + "] " + [...new Set(file.edits.map((edit) => edit.line))].join(","));
  if (plan.files.length > shown.length) fileLines.push("… +" + String(plan.files.length - shown.length));
  const conflict = plan.conflicts.length === 0 ? [] : ["UWAGA: nazwa " + plan.new_name + " już istnieje: " + plan.conflicts.join("; ")];
  const leftovers = formatReferences(plan.leftovers, 8).split(plan.root + "/").join("").split("\n");
  return {
    summary: "zmiana nazwy " + plan.symbol + " → " + plan.new_name + ": " + String(plan.total) + " zmian w " + String(plan.files.length) + " plikach (" + plan.analysis + notes + ")" + bench.inPlace(plan.root) + "; podgląd, niczego nie zapisano",
    body: [...conflict, ...fileLines, ...leftovers],
    brief: [...conflict, leftovers[0] ?? ""],
    data: { ...plan, count: plan.total, items: shown },
  };
}

export { planRename, renameReport, fromWorkspaceEdit };
export type { TextEdit, FileEdits, RenamePlan };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
