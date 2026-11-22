// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: prymitywy tekstowe warstwy bezpieczeństwa.
// Odpowiedzialność: moduł dostarcza podstawowe operacje na treści plików tekstowych, w tym sumę
// kontrolną SHA-256, wykrywanie i normalizację znaków końca wiersza, podział na wiersze, rozpoznanie
// treści binarnej oraz dekodowanie UTF-8, ustalenie jednostki wcięcia, a także obliczenie bloków
// zmienionych wierszy, statystyki różnicy i różnicy zunifikowanej.
// Zależności: moduł korzysta z funkcji skrótu modułu node:crypto.

import { createHash } from "node:crypto";

/** Rodzaj znaku końca wiersza: pojedynczy znak nowego wiersza albo para znaków powrotu karetki i nowego wiersza. */
type Eol = "\n" | "\r\n";

/** Zakres zmiany wierszy: `[aStart, aEnd)` w treści przed i `[bStart, bEnd)` w treści po. */
interface LineChange {
  aStart: number;
  aEnd: number;
  bStart: number;
  bEnd: number;
}

/** Statystyka różnicy dwóch treści: liczba wierszy dodanych i usuniętych. */
interface DiffStat {
  added: number;
  removed: number;
}

/** Granica rozmiaru tablicy programowania dynamicznego; ponad nią różnica jest jednym blokiem. */
const DIFF_CELLS_MAX = 4_000_000;
const BINARY_PROBE_BYTES = 8000;

/**
 * Oblicza skrót SHA-256 danych.
 *
 * @param data Tekst albo bajty do zahaszowania.
 * @returns Skrót zapisany szesnastkowo małymi literami.
 */
function sha256(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

/** Dominujący znak końca wiersza; plik bez końców wierszy ma `\n`. */
function detectEol(text: string): Eol {
  const crlf = text.split("\r\n").length - 1;
  const lf = text.split("\n").length - 1 - crlf;
  return crlf > lf ? "\r\n" : "\n";
}

/**
 * Normalizuje zakończenia wierszy tekstu do wskazanego rodzaju.
 *
 * @param text Tekst o dowolnych zakończeniach wierszy (`\n` albo `\r\n`).
 * @param eol Docelowe zakończenie wiersza.
 * @returns Tekst ze wszystkimi zakończeniami wierszy zamienionymi na docelowe.
 */
function toEol(text: string, eol: Eol): string {
  const unified = text.replace(/\r\n/g, "\n");
  return eol === "\n" ? unified : unified.replace(/\n/g, "\r\n");
}

/** Pozycje początków wierszy; pierwszy element to zawsze 0. */
function lineStarts(text: string): number[] {
  const starts = [0];
  for (let index = text.indexOf("\n"); index !== -1; index = text.indexOf("\n", index + 1)) starts.push(index + 1);
  return starts;
}

/** Numer wiersza (od 1) zawierającego pozycję `offset`. */
function lineAt(starts: readonly number[], offset: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((starts[middle] ?? 0) <= offset) low = middle;
    else high = middle - 1;
  }
  return low + 1;
}

/** Wiersze bez znaków końca; końcowy znak nowego wiersza nie tworzy pustego wiersza. */
function splitLines(text: string): string[] {
  if (text === "") return [];
  const lines = text.split("\n").map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line));
  if (text.endsWith("\n")) lines.pop();
  return lines;
}

/** Wiersze z zachowanymi znakami końca; suma elementów odtwarza tekst. */
function keepLines(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

/**
 * Rozpoznaje dane binarne na podstawie obecności bajtu zerowego w początkowym fragmencie.
 *
 * @param data Bajty do sprawdzenia.
 * @returns `true`, gdy początkowy fragment danych zawiera bajt zerowy; w przeciwnym razie `false`.
 */
function isBinary(data: Uint8Array): boolean {
  return data.subarray(0, BINARY_PROBE_BYTES).includes(0);
}

/** Tekst UTF-8 albo `null` dla treści binarnej lub niepoprawnie zakodowanej. */
function decodeText(data: Uint8Array): string | null {
  if (isBinary(data)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    return null;
  }
}

/**
 * Zwraca wcięcie wiersza, czyli początkowy ciąg spacji i znaków tabulacji.
 *
 * @param line Wiersz tekstu.
 * @returns Wcięcie wiersza; pusty tekst, gdy wiersz nie jest wcięty.
 */
function indentOf(line: string): string {
  return /^[ \t]*/.exec(line)?.[0] ?? "";
}

/** Jednostka wcięcia pliku: tabulator albo najczęstszy przyrost spacji; plik bez wcięć ma dwie spacje. */
function indentUnit(text: string): string {
  const counts = new Map<number, number>();
  let tabs = 0;
  let previous = 0;
  for (const line of splitLines(text)) {
    if (line.trim() === "") continue;
    const lead = indentOf(line);
    if (lead.startsWith("\t")) tabs += 1;
    const step = lead.length - previous;
    if (!lead.includes("\t") && step > 0) counts.set(step, (counts.get(step) ?? 0) + 1);
    previous = lead.length;
  }
  const spaces = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  if (tabs > 0 && tabs >= (spaces?.[1] ?? 0)) return "\t";
  return " ".repeat(spaces?.[0] ?? 2);
}

function commonPrefix(a: readonly string[], b: readonly string[]): number {
  const limit = Math.min(a.length, b.length);
  let count = 0;
  while (count < limit && a[count] === b[count]) count += 1;
  return count;
}

function commonSuffix(a: readonly string[], b: readonly string[], skip: number): number {
  const limit = Math.min(a.length, b.length) - skip;
  let count = 0;
  while (count < limit && a[a.length - 1 - count] === b[b.length - 1 - count]) count += 1;
  return count;
}

/** Tablica długości najdłuższego wspólnego podciągu dla sufiksów `a[i..]` i `b[j..]`. */
function lcsTable(a: readonly string[], b: readonly string[]): Uint32Array {
  const width = b.length + 1;
  const table = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      const cell = i * width + j;
      if (a[i] === b[j]) table[cell] = (table[cell + width + 1] ?? 0) + 1;
      else table[cell] = Math.max(table[cell + width] ?? 0, table[cell + 1] ?? 0);
    }
  }
  return table;
}

function walkTable(a: readonly string[], b: readonly string[], table: Uint32Array, shift: number): LineChange[] {
  const width = b.length + 1;
  const changes: LineChange[] = [];
  let i = 0;
  let j = 0;
  let open: LineChange | null = null;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      open = null;
      i += 1;
      j += 1;
      continue;
    }
    if (open === null) {
      open = { aStart: i + shift, aEnd: i + shift, bStart: j + shift, bEnd: j + shift };
      changes.push(open);
    }
    const down = i < a.length ? (table[(i + 1) * width + j] ?? 0) : -1;
    const right = j < b.length ? (table[i * width + j + 1] ?? 0) : -1;
    if (down >= right) i += 1;
    else j += 1;
    open.aEnd = i + shift;
    open.bEnd = j + shift;
  }
  return changes;
}

/** Bloki zmienionych wierszy między dwiema listami wierszy. */
function lineChanges(a: readonly string[], b: readonly string[]): LineChange[] {
  const prefix = commonPrefix(a, b);
  const suffix = commonSuffix(a, b, prefix);
  const middleA = a.slice(prefix, a.length - suffix);
  const middleB = b.slice(prefix, b.length - suffix);
  if (middleA.length === 0 && middleB.length === 0) return [];
  if (middleA.length === 0 || middleB.length === 0 || (middleA.length + 1) * (middleB.length + 1) > DIFF_CELLS_MAX) {
    return [{ aStart: prefix, aEnd: prefix + middleA.length, bStart: prefix, bEnd: prefix + middleB.length }];
  }
  return walkTable(middleA, middleB, lcsTable(middleA, middleB), prefix);
}

/**
 * Zlicza wiersze dodane i usunięte między dwiema wersjami tekstu.
 *
 * @param before Treść przed zmianą.
 * @param after Treść po zmianie.
 * @returns Liczby wierszy dodanych i usuniętych.
 */
function diffStat(before: string, after: string): DiffStat {
  let added = 0;
  let removed = 0;
  for (const change of lineChanges(splitLines(before), splitLines(after))) {
    added += change.bEnd - change.bStart;
    removed += change.aEnd - change.aStart;
  }
  return { added, removed };
}

function hunkRange(start: number, count: number): string {
  return String(count === 0 ? start : start + 1) + (count === 1 ? "" : "," + String(count));
}

function groupChanges(changes: readonly LineChange[], context: number): LineChange[][] {
  const groups: LineChange[][] = [];
  for (const change of changes) {
    const group = groups[groups.length - 1];
    const last = group?.[group.length - 1];
    if (group !== undefined && last !== undefined && change.aStart - last.aEnd <= context * 2) group.push(change);
    else groups.push([change]);
  }
  return groups;
}

function renderHunk(group: readonly LineChange[], a: readonly string[], b: readonly string[], context: number): string[] {
  const first = group[0] as LineChange;
  const last = group[group.length - 1] as LineChange;
  const aFrom = Math.max(0, first.aStart - context);
  const aTo = Math.min(a.length, last.aEnd + context);
  const bFrom = Math.max(0, first.bStart - context);
  const bTo = Math.min(b.length, last.bEnd + context);
  const lines = ["@@ -" + hunkRange(aFrom, aTo - aFrom) + " +" + hunkRange(bFrom, bTo - bFrom) + " @@"];
  let cursor = aFrom;
  for (const change of group) {
    for (const line of a.slice(cursor, change.aStart)) lines.push(" " + line);
    for (const line of a.slice(change.aStart, change.aEnd)) lines.push("-" + line);
    for (const line of b.slice(change.bStart, change.bEnd)) lines.push("+" + line);
    cursor = change.aEnd;
  }
  for (const line of a.slice(cursor, aTo)) lines.push(" " + line);
  return lines;
}

/** Różnica w formacie unified; pusty napis oznacza brak różnic. */
function unifiedDiff(before: string, after: string, label: string, context = 3): string {
  const a = splitLines(before);
  const b = splitLines(after);
  const changes = lineChanges(a, b);
  if (changes.length === 0) return "";
  const lines = ["--- " + label, "+++ " + label];
  for (const group of groupChanges(changes, context)) lines.push(...renderHunk(group, a, b, context));
  return lines.join("\n") + "\n";
}

export { sha256, detectEol, toEol, lineStarts, lineAt, splitLines, keepLines, isBinary, decodeText, indentOf, indentUnit, lineChanges, diffStat, unifiedDiff };
export type { Eol, LineChange, DiffStat };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
