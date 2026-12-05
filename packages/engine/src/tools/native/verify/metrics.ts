// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/verify/metrics.ts
// Responsibility:   Moduł metrics.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: weryfikacja — metryki jakości kodu.
 *
 * Moduł wyznacza metryki jakości kodu źródłowego niezależne od zewnętrznych narzędzi: złożoność
 * cyklomatyczną poszczególnych funkcji względem progu oraz powtórzone bloki kodu wykrywane przez
 * porównanie okien znormalizowanych wierszy. Udostępnia też porządkowanie i opis ustaleń jakości
 * według wagi, rodzaju kontroli i położenia w pliku.
 *
 * Zależności: moduł skrótów kryptograficznych i ścieżek środowiska wykonawczego, moduł kontroli
 * bezpieczeństwa rozpoznający regiony kodu oraz moduł pomiaru złożoności programu.
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco Official; wszelkie prawa zastrzeżone.
 */

import { createHash } from "node:crypto";
import { extname } from "node:path";
import { languageOf, maskNonCode, scanRegions } from "../safety/index.ts";
import { complexityOf, functionComplexities } from "./complexity.ts";

/** To rodzaje kontroli jakości kodu rozpoznawane przez program, w kolejności prezentacji. */
const CHECK_KINDS = ["lint", "types", "format", "complexity", "duplication"] as const;
/** To wagi ustaleń jakości w kolejności malejącej istotności. */
const SEVERITY_ORDER = ["error", "warning", "info"] as const;
const BRACE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts", ".go", ".rs", ".java", ".c", ".h", ".cpp", ".cs", ".php"]);
const PYTHON_EXTENSIONS = new Set([".py", ".pyi"]);

/** To rodzaj kontroli jakości kodu: lint, typy, format, złożoność albo duplikacja. */
type CheckKind = (typeof CHECK_KINDS)[number];
/** To waga ustalenia analizy: błąd, ostrzeżenie albo informacja. */
type Severity = (typeof SEVERITY_ORDER)[number];

/** To pojedyncze ustalenie analizy: waga, rodzaj kontroli, program, położenie w pliku, reguła i komunikat. */
interface Finding {
  severity: Severity;
  check: CheckKind;
  tool: string;
  file: string;
  line: number;
  column: number;
  rule: string;
  message: string;
}

/** To plik źródłowy poddawany pomiarom: nazwa oraz treść. */
interface SourceFile {
  file: string;
  text: string;
}

/** To raport duplikacji kodu: ustalenia, liczba wierszy, liczba wierszy zduplikowanych i udział procentowy. */
interface DuplicationReport {
  findings: Finding[];
  lines: number;
  duplicated: number;
  percent: number;
}

/** Rozstrzyga, czy plik o danej nazwie jest plikiem kodu źródłowego objętym pomiarem metryk. */
function isSource(file: string): boolean {
  const extension = extname(file).toLowerCase();
  return BRACE_EXTENSIONS.has(extension) || PYTHON_EXTENSIONS.has(extension);
}

function maskedCode(file: string, text: string): string {
  const language = PYTHON_EXTENSIONS.has(extname(file).toLowerCase()) ? "python" : languageOf(file);
  return maskNonCode(text, scanRegions(text, language));
}

/** Funkcje i metody pliku o złożoności ponad próg; każda funkcja jest liczona osobno. */
function complexityFindings(source: SourceFile, maximum: number): { findings: Finding[]; highest: number; functions: number } {
  const findings: Finding[] = [];
  const measured = functionComplexities(source.file, source.text);
  let highest = 0;
  for (const item of measured) {
    highest = Math.max(highest, item.complexity);
    if (item.complexity > maximum)
      findings.push({ severity: "error", check: "complexity", tool: "builtin", file: source.file, line: item.line, column: 1, rule: "complexity", message: item.name + ": złożoność cyklomatyczna " + String(item.complexity) + " > " + String(maximum) });
  }
  return { findings, highest, functions: measured.length };
}

interface CodeLine {
  text: string;
  line: number;
}

function significantLines(source: SourceFile): CodeLine[] {
  const lines: CodeLine[] = [];
  const masked = maskedCode(source.file, source.text).split("\n");
  for (const [index, raw] of masked.entries()) {
    const text = raw.replace(/\s+/g, " ").trim();
    if (text.replace(/[^\p{L}\p{N}]/gu, "").length < 3) continue;
    if (/^(?:import\b|from\b.*\bimport\b|use\b|export \x7b|package\b|#include\b)/.test(text)) continue;
    lines.push({ text, line: index + 1 });
  }
  return lines;
}

interface WindowPlace {
  file: number;
  index: number;
}

interface Run {
  file: number;
  first: number;
  last: number;
  partnerFile: number;
  partnerFirst: number;
  partnerLast: number;
}

function windowHash(lines: readonly CodeLine[], from: number, size: number): string {
  const hash = createHash("sha1");
  for (let offset = 0; offset < size; offset += 1) hash.update((lines[from + offset] as CodeLine).text + "\n");
  return hash.digest("base64");
}

/** Najwcześniejsze wystąpienie okna, o ile leży przed wskazanym miejscem i nie nachodzi na nie. */
function earlierPartner(places: readonly WindowPlace[], file: number, index: number, size: number): WindowPlace | null {
  const first = places[0];
  if (first === undefined || first.file > file || (first.file === file && first.index + size > index)) return null;
  return first;
}

/**
 * Wykrywa powtórzone bloki kodu: okna znormalizowanych wierszy o długości minimalnej są porównywane
 * skrótem, a sąsiednie okna tej samej pary łączone w jeden blok. Zgłaszane jest drugie wystąpienie bloku.
 */
function duplicationReport(sources: readonly SourceFile[], minimumLines: number): DuplicationReport {
  const files = sources.map(significantLines);
  const windows = new Map<string, WindowPlace[]>();
  const hashes: string[][] = files.map((lines, file) => {
    const own: string[] = [];
    for (let index = 0; index + minimumLines <= lines.length; index += 1) {
      const hash = windowHash(lines, index, minimumLines);
      own.push(hash);
      windows.set(hash, [...(windows.get(hash) ?? []), { file, index }]);
    }
    return own;
  });
  const runs: Run[] = [];
  for (const [file, own] of hashes.entries()) {
    let current: Run | null = null;
    for (const [index, hash] of own.entries()) {
      const partner = earlierPartner(windows.get(hash) ?? [], file, index, minimumLines);
      if (partner !== null && current !== null && current.last === index - 1 && current.partnerFile === partner.file && current.partnerLast === partner.index - 1) {
        current.last = index;
        current.partnerLast = partner.index;
        continue;
      }
      if (current !== null) runs.push(current);
      current = partner === null ? null : { file, first: index, last: index, partnerFile: partner.file, partnerFirst: partner.index, partnerLast: partner.index };
    }
    if (current !== null) runs.push(current);
  }
  return summarizeRuns(sources, files, runs, minimumLines);
}

function summarizeRuns(sources: readonly SourceFile[], files: readonly CodeLine[][], runs: readonly Run[], size: number): DuplicationReport {
  const duplicated = new Set<string>();
  const findings: Finding[] = [];
  const lineOf = (file: number, index: number): number => files[file]?.[index]?.line ?? 0;
  for (const run of runs) {
    const length = run.last - run.first + size;
    for (let offset = 0; offset < length; offset += 1) {
      duplicated.add(String(run.file) + ":" + String(run.first + offset));
      duplicated.add(String(run.partnerFile) + ":" + String(run.partnerFirst + offset));
    }
    const origin = (sources[run.partnerFile]?.file ?? "") + ":" + String(lineOf(run.partnerFile, run.partnerFirst)) + "-" + String(lineOf(run.partnerFile, run.partnerLast + size - 1));
    findings.push({ severity: "warning", check: "duplication", tool: "builtin", file: sources[run.file]?.file ?? "", line: lineOf(run.file, run.first), column: 1, rule: "duplication", message: "powtórzony blok " + String(length) + " wierszy kodu; pierwowzór " + origin });
  }
  const lines = files.reduce((sum, own) => sum + own.length, 0);
  return { findings, lines, duplicated: duplicated.size, percent: lines === 0 ? 0 : Math.round((duplicated.size / lines) * 1000) / 10 };
}

/** Ranga wagi ustalenia służąca do porządkowania; niższa wartość oznacza wyższą wagę. */
function severityRank(severity: Severity): number {
  return SEVERITY_ORDER.indexOf(severity);
}

/** Usuwa powtórzenia i porządkuje ustalenia: waga, rodzaj kontroli, plik, wiersz. */
function orderFindings(findings: readonly Finding[]): Finding[] {
  const unique = new Map<string, Finding>();
  for (const finding of findings) {
    const key = [finding.file, finding.line, finding.rule, finding.message].join("\0");
    const known = unique.get(key);
    if (known === undefined || severityRank(finding.severity) < severityRank(known.severity)) unique.set(key, finding);
  }
  return [...unique.values()].sort(
    (left, right) =>
      severityRank(left.severity) - severityRank(right.severity) || CHECK_KINDS.indexOf(left.check) - CHECK_KINDS.indexOf(right.check) || left.file.localeCompare(right.file) || left.line - right.line || left.column - right.column,
  );
}

/** Składa jednowierszowy opis ustalenia jakości: waga, położenie w pliku, pochodzenie i treść. */
function describeFinding(finding: Finding): string {
  const place = finding.file === "" ? "(projekt)" : finding.file + (finding.line > 0 ? ":" + String(finding.line) + (finding.column > 1 ? ":" + String(finding.column) : "") : "");
  const origin = finding.rule === "" || finding.rule === "format" ? finding.tool : finding.tool + " " + finding.rule;
  return finding.severity.charAt(0).toUpperCase() + " " + place + " [" + origin + "] " + finding.message;
}

export { CHECK_KINDS, SEVERITY_ORDER, isSource, complexityOf, complexityFindings, duplicationReport, orderFindings, describeFinding, severityRank };
export type { CheckKind, Severity, Finding, SourceFile, DuplicationReport };

/*
 * (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
 * Licencja własnościowa Danaco Official; redystrybucja, modyfikacja i użycie poza warunkami licencji są zabronione.
 * Kontakt wsparcia: support@danaco-group.pl.
 * Koniec pliku.
 */

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
