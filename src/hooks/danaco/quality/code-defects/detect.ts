// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wykrywanie wad kodowania: reguły komentarzy, oznaczeń i kodu składają się w jedno sprawdzenie.
// Wejściem jest tekst z językiem, ścieżką i zbiorem wierszy dodanych, a wyjściem lista trafień
// posortowana po wierszu. Osobna funkcja sprawdza treść commitu.

import { scanSource } from "./comments.ts";
import type { CommentBlock, SourceStyle } from "./comments.ts";
import { debugLogs, declarationDefects, placeholders } from "./code-rules.ts";
import {
  commentInLogic,
  commentTooLong,
  commentedOutCode,
  isDirective,
  lineTooLong,
  telegraphicComment,
  truncatedComment,
} from "./comment-rules.ts";
import { labelHits, labelledFileName, numberedListStarts } from "./labels.ts";
import { imageWordDefect, moduleTemplateDefect, verblessDefect } from "./prose-rules.ts";
import type { Defect, DefectSettings } from "./types.ts";

// --- Wejście sprawdzenia ---
/**
 * Wejście sprawdzenia treści: tekst, ścieżka, styl komentarzy, znacznik nowego pliku, znacznik
 * repozytorium ze standardem Danaco Code, znacznik pliku wyjścia terminala i zbiór numerów
 * wierszy dodanych (`null` oznacza, że cała treść jest dodana).
 */
interface DetectInput {
  text: string;
  path: string;
  style: SourceStyle;
  newFile: boolean;
  danacoStandard: boolean;
  cliOutput: boolean;
  added: ReadonlySet<number> | null;
  before?: string;
}

// --- Pomocnicze ---
/** Zwraca fragment wiersza tekstu do pokazania w komunikacie. */
function excerpt(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > 80 ? flat.slice(0, 77) + "..." : flat;
}

/** Zwraca głębokość klamer przed każdym wierszem (od jedynki) w kodzie bez komentarzy. */
function depthBefore(masked: string): (line: number) => number {
  const depths: number[] = [0, 0];
  let depth = 0;
  for (const row of masked.split("\n")) {
    for (const character of row) {
      if (character === "{") depth++;
      else if (character === "}") depth = Math.max(0, depth - 1);
    }
    depths.push(depth);
  }
  return (line) => depths[line] ?? 0;
}

// --- Trafienia z komentarzy ---
/** Zwraca trafienia oznaczeń i numeracji w wierszach jednego komentarza. */
function commentLabelDefects(block: CommentBlock, settings: DefectSettings): Defect[] {
  if (isDirective(block)) return [];
  const found: Defect[] = [];
  for (const row of block.lines)
    for (const hit of labelHits(row.text, settings))
      found.push({ rule: hit.rule, severity: "deny", line: row.line, excerpt: excerpt(row.text) });
  for (const line of numberedListStarts(block.lines, settings.numberedMin))
    found.push({ rule: "numbered-list-in-comment", severity: "deny", line, excerpt: excerpt(block.lines.find((row) => row.line === line)?.text ?? "") });
  return found;
}

/** Zbiera trafienia wszystkich reguł komentarzy dla jednego komentarza. */
function commentDefects(
  block: CommentBlock,
  rows: readonly string[],
  settings: DefectSettings,
  input: DetectInput,
  depthAt: (line: number) => number,
): Defect[] {
  const found = commentLabelDefects(block, settings);
  const telegraphic = telegraphicComment(block, rows, settings, input.style === "hash");
  const prose = isDirective(block) || commentedOutCode(block) !== undefined ? [] : [
    telegraphic === undefined ? verblessDefect(block, settings) : undefined,
    moduleTemplateDefect(block, block.startLine <= 6),
    imageWordDefect(block, settings),
  ];
  const optional = [
    ...prose,
    truncatedComment(block),
    telegraphic,
    commentTooLong(block, settings, input.style === "hash"),
    input.danacoStandard && input.style === "slash" ? commentInLogic(block, depthAt) : undefined,
    input.style === "slash" ? commentedOutCode(block) : undefined,
  ];
  for (const defect of optional) if (defect !== undefined) found.push(defect);
  if (input.danacoStandard) found.push(...lineTooLong(block, rows, settings));
  return found;
}

// --- Trafienia z nazw testów ---
/** Wywołanie `test`, `it` albo `describe` z literałem tekstowym jako pierwszym argumentem. */
const TEST_CALL = /\b(?:test|it|describe)(?:\.\w+)?\s*\(\s*(["'`])/g;

/** Zwraca tekst literału z `code` zaczynającego się za ogranicznikiem, bez ogranicznika. */
function literalAt(code: string, quoteIndex: number): string {
  const quote = code[quoteIndex];
  let index = quoteIndex + 1;
  while (index < code.length && code[index] !== quote && code[index] !== "\n") index += code[index] === "\\" ? 2 : 1;
  return code.slice(quoteIndex + 1, index);
}

/**
 * Zwraca trafienia oznaczeń w tytułach testów. Wywołania szuka w kodzie z zamaskowanymi
 * literałami, więc przykład wywołania zapisany jako dane w napisie nie jest trafieniem; tytuł
 * pochodzi z kodu z zachowanymi literałami.
 */
function testTitleDefects(masked: string, code: string, settings: DefectSettings): Defect[] {
  const found: Defect[] = [];
  for (const match of masked.matchAll(TEST_CALL)) {
    const quoteIndex = (match.index ?? 0) + match[0].length - 1;
    const title = literalAt(code, quoteIndex);
    const line = masked.slice(0, match.index ?? 0).split("\n").length;
    for (const hit of labelHits(title, settings))
      found.push({ rule: hit.rule, severity: "deny", line, excerpt: excerpt(title) });
  }
  return found;
}

// Udział liczymy jak walidator style_guard: znaki wszystkich komentarzy razem z nagłówkiem
// i znakami nowego wiersza wewnątrz bloków, podzielone przez długość całego pliku.
function commentShare(text: string, comments: readonly CommentBlock[]): number {
  const size = comments.reduce((sum, block) => {
    const rows = block.lines.reduce((total, row) => total + row.length, 0);
    return sum + rows + (block.kind === "line" ? 0 : block.lines.length - 1);
  }, 0);
  return size / Math.max(text.length, 1);
}

// --- Sprawdzenie treści ---
function tidy(defects: Defect[]): Defect[] {
  const seen = new Set<string>();
  return defects
    .filter((defect) => {
      const key = defect.rule + ":" + defect.line;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => a.line - b.line || a.rule.localeCompare(b.rule));
}

/**
 * Sprawdza treść pliku źródłowego i zwraca trafienia w wierszach dodanych, bez reguł wyłączonych
 * w ustawieniach. Nazwa pliku jest sprawdzana tylko dla nowego pliku i raportowana w wierszu 1.
 */
function detectDefects(input: DetectInput, settings: DefectSettings): Defect[] {
  const scan = scanSource(input.text, input.style);
  const rows = input.text.split("\n");
  const depthAt = depthBefore(scan.masked);
  const found: Defect[] = [];
  for (const block of scan.comments) found.push(...commentDefects(block, rows, settings, input, depthAt));
  found.push(...placeholders(scan.code, scan.comments, input.style));
  found.push(...declarationDefects(scan.masked, input.style, settings));
  if (input.style === "slash") {
    found.push(...testTitleDefects(scan.masked, scan.code, settings));
    if (!input.cliOutput) found.push(...debugLogs(scan.masked));
  }
  if (input.newFile) {
    const baseName = (input.path.split("/").pop() ?? "").replace(/\.[^.]*$/, "");
    const token = labelledFileName(baseName, settings);
    if (token !== undefined)
      found.push({ rule: "label-in-file-name", severity: "deny", line: 1, excerpt: excerpt(input.path.split("/").pop() ?? "") });
  }
  const share = commentShare(input.text, scan.comments);
  const previous = input.before === undefined ? 0 : commentShare(input.before, scanSource(input.before, input.style).comments);
  const tolerated = settings.commentShareExisting === "no-increase" && input.before !== undefined && share <= previous;
  if (input.text.length >= settings.commentShareMinChars && share > settings.commentShareMax && !tolerated)
    found.push({ rule: "comment-share", severity: "deny", line: 1, excerpt: (share * 100).toFixed(1) + "%" });
  const fileLevel = new Set(["label-in-file-name", "comment-share"]);
  const visible = found.filter(
    (defect) => !settings.disabled.has(defect.rule) && (input.added === null || input.added.has(defect.line) || fileLevel.has(defect.rule)),
  );
  return tidy(visible);
}

/** Zakres w nagłówku commitu w formacie Conventional Commits: `typ(zakres): opis`. */
const COMMIT_SCOPE = /^[a-z]+\(([^)\n]*)\)!?:/;

/** Oznaczenie zapisane jako cały zakres nagłówka commitu (`G01`, `W-42`). */
const SCOPE_LABEL = /^[A-Z]{1,3}-?\d{1,3}$/;

/** Zwraca trafienie, gdy zakres nagłówka commitu jest wymyślonym oznaczeniem. */
function commitScopeDefect(header: string, settings: DefectSettings): Defect | undefined {
  const scope = COMMIT_SCOPE.exec(header)?.[1] ?? "";
  const label = scope.split(/[,/]/).map((part) => part.trim()).find((part) => SCOPE_LABEL.test(part) && !settings.allowLabels.has(part.toUpperCase()));
  return label === undefined ? undefined : { rule: "label-in-position", severity: "deny", line: 1, excerpt: excerpt(header) };
}

/**
 * Sprawdza treść commitu: oznaczenia (także w zakresie nagłówka), rzeczowniki z numerami i listy
 * numerowane. Numery wierszy dotyczą treści commitu.
 */
function detectCommitMessage(message: string, settings: DefectSettings): Defect[] {
  const rows = message.split("\n").map((text, index) => ({ line: index + 1, text }));
  const found: Defect[] = [];
  const scope = commitScopeDefect(rows[0]?.text ?? "", settings);
  if (scope !== undefined) found.push(scope);
  for (const row of rows)
    for (const hit of labelHits(row.text, settings))
      found.push({ rule: hit.rule, severity: "deny", line: row.line, excerpt: excerpt(row.text) });
  for (const line of numberedListStarts(rows, settings.numberedMin))
    found.push({ rule: "numbered-list-in-comment", severity: "deny", line, excerpt: excerpt(rows[line - 1]?.text ?? "") });
  return tidy(found.filter((defect) => !settings.disabled.has(defect.rule)));
}

export { detectCommitMessage, detectDefects };
export type { DetectInput };
