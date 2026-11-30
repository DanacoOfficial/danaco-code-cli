// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: ledger (składowa debugowania programu agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł prowadzi rejestr pokrycia odczytu plików zakresu: zapisuje dostarczone
//   zakresy wierszy, aktualizuje pokrycie po edycji treści, wyznacza braki oraz liczy miary pokrycia
//   i składa ich tekstową prezentację.
// Zależności: typ miar pokrycia z modułu `types`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { CoverageTotals } from "./types.ts";

/** Zakres wierszy liczony od jedności, obustronnie domknięty. */
type Range = [number, number];

/** Wpis pliku w rejestrze pokrycia: ścieżka, przynależność do zakresu, liczba wierszy, skrót treści i odczytane zakresy. */
interface FileEntry {
  path: string;
  scope: boolean;
  lines: number;
  hash: string;
  size: number;
  mtimeMs: number;
  ranges: Range[];
  /** Wiersz dłuższy niż strona odczytu: liczba dostarczonych znaków od początku. */
  partial: { line: number; upto: number } | null;
  note: string;
}

/** Plik nieodczytany w całości: ścieżka, zakresy wierszy pozostające do odczytu i ich liczba. */
interface UnreadFile {
  path: string;
  ranges: Range[];
  lines: number;
}

/**
 * Scala zakresy wierszy w rozłączne zakresy uporządkowane rosnąco.
 *
 * @param ranges Zakresy wierszy w postaci par początek i koniec.
 * @returns Zakresy po scaleniu.
 */
function mergeRanges(ranges: readonly Range[]): Range[] {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  const merged: Range[] = [];
  for (const [from, to] of sorted) {
    const last = merged[merged.length - 1];
    if (last !== undefined && from <= last[1] + 1) last[1] = Math.max(last[1], to);
    else merged.push([from, to]);
  }
  return merged;
}

function clip(ranges: readonly Range[], from: number, to: number, shift: number): Range[] {
  const result: Range[] = [];
  for (const [start, end] of ranges) {
    const low = Math.max(start, from);
    const high = Math.min(end, to);
    if (low <= high) result.push([low + shift, high + shift]);
  }
  return result;
}

/**
 * Zlicza wiersze objęte zakresami, włącznie z ich końcami.
 *
 * @param ranges Zakresy wierszy.
 * @returns Łączna liczba wierszy.
 */
function count(ranges: readonly Range[]): number {
  return ranges.reduce((sum, [from, to]) => sum + to - from + 1, 0);
}

/** Zakresy wierszy `1..lines` spoza podanych zakresów. */
function complement(ranges: readonly Range[], lines: number): Range[] {
  const missing: Range[] = [];
  let next = 1;
  for (const [from, to] of ranges) {
    if (from > next) missing.push([next, from - 1]);
    next = Math.max(next, to + 1);
  }
  if (next <= lines) missing.push([next, lines]);
  return missing;
}

/**
 * Zapisuje zakresy wierszy w postaci tekstowej, na przykład „3, 5-9”.
 *
 * @param ranges Zakresy wierszy.
 * @returns Zakresy rozdzielone przecinkami; zakres jednowierszowy zapisany jest jedną liczbą.
 */
function formatRanges(ranges: readonly Range[]): string {
  return ranges.map(([from, to]) => (from === to ? String(from) : from + "-" + to)).join(", ");
}

/** Liczba wspólnych wierszy początkowych i końcowych dwóch wersji pliku. */
function commonEnds(before: BigUint64Array, after: BigUint64Array): { prefix: number; suffix: number } {
  const limit = Math.min(before.length, after.length);
  let prefix = 0;
  while (prefix < limit && before[prefix] === after[prefix]) prefix += 1;
  let suffix = 0;
  while (suffix < limit - prefix && before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) suffix += 1;
  return { prefix, suffix };
}

function lineKeys(lines: readonly string[]): BigUint64Array {
  const keys = new BigUint64Array(lines.length);
  for (let index = 0; index < lines.length; index += 1) keys[index] = BigInt(Bun.hash(lines[index] ?? ""));
  return keys;
}

/**
 * Prowadzi rejestr pokrycia odczytu plików zakresu, przechowując dla każdego pliku odczytane
 * zakresy wierszy oraz skrót treści używany do aktualizacji pokrycia po edycji.
 */
class Ledger {
  readonly entries = new Map<string, FileEntry>();
  private readonly keys = new Map<string, BigUint64Array>();

  add(entry: FileEntry, lines: readonly string[]): void {
    this.entries.set(entry.path, entry);
    this.keys.set(entry.path, lineKeys(lines));
  }

  get(path: string): FileEntry | undefined {
    return this.entries.get(path);
  }

  /** Zapisuje wiersze faktycznie dostarczone agentowi. */
  /**
   * Zapisuje zakres wierszy faktycznie dostarczonych agentowi dla wskazanego pliku.
   *
   * @param path Ścieżka pliku.
   * @param from Pierwszy dostarczony wiersz.
   * @param to Ostatni dostarczony wiersz.
   * @returns Metoda nie zwraca wartości; jej efektem jest aktualizacja odczytanych zakresów pliku.
   */
  markRead(path: string, from: number, to: number): void {
    const entry = this.entries.get(path);
    if (entry === undefined || from > to) return;
    entry.ranges = mergeRanges([...entry.ranges, [Math.max(1, from), Math.min(entry.lines, to)]]);
  }

  /** Zapisuje dostarczony odcinek długiego wiersza; wiersz liczy się po dostarczeniu wszystkich znaków kolejno. */
  markSegment(path: string, line: number, from: number, to: number, length: number): boolean {
    const entry = this.entries.get(path);
    if (entry === undefined) return false;
    const upto = entry.partial !== null && entry.partial.line === line ? entry.partial.upto : 0;
    if (from > upto) return false;
    const reached = Math.max(upto, to);
    if (reached >= length) {
      entry.partial = null;
      this.markRead(path, line, line);
      return true;
    }
    entry.partial = { line, upto: reached };
    return false;
  }

  isCovered(path: string, from: number, to: number): boolean {
    const entry = this.entries.get(path);
    return entry !== undefined && entry.ranges.some(([start, end]) => start <= from && to <= end);
  }

  missingIn(path: string, from: number, to: number): Range[] {
    const entry = this.entries.get(path);
    if (entry === undefined) return [[from, to]];
    return clip(complement(entry.ranges, entry.lines), from, to, 0);
  }

  /** Nowa treść pliku: pokrycie zachowują wyłącznie niezmienione wiersze początku i końca. */
  replace(path: string, lines: readonly string[], facts: { hash: string; size: number; mtimeMs: number }): Range | null {
    const entry = this.entries.get(path);
    if (entry === undefined) return null;
    const before = this.keys.get(path) ?? new BigUint64Array(0);
    const after = lineKeys(lines);
    const { prefix, suffix } = commonEnds(before, after);
    const head = clip(entry.ranges, 1, prefix, 0);
    const tail = clip(entry.ranges, before.length - suffix + 1, before.length, after.length - before.length);
    entry.ranges = mergeRanges([...head, ...tail]);
    entry.lines = after.length;
    entry.partial = null;
    Object.assign(entry, facts);
    this.keys.set(path, after);
    return prefix + suffix >= after.length ? null : [prefix + 1, after.length - suffix];
  }

  /** Plik usunięty albo binarny przestaje należeć do zakresu wierszy. */
  drop(path: string, note: string): void {
    const entry = this.entries.get(path);
    if (entry === undefined) return;
    Object.assign(entry, { lines: 0, ranges: [], partial: null, note, hash: "", size: 0, mtimeMs: 0 });
    this.keys.set(path, new BigUint64Array(0));
  }

  /** Plik zepsuty edycją agenta pozostaje w zakresie jako nieodczytany w całości i blokuje pełne pokrycie. */
  invalidate(path: string, note: string): void {
    const entry = this.entries.get(path);
    if (entry === undefined) return;
    Object.assign(entry, { lines: Math.max(1, entry.lines), ranges: [], partial: null, note });
  }

  /**
   * Wyznacza miary pokrycia zakresu: liczby plików i wierszy oraz liczby już odczytane.
   *
   * @returns Miary pokrycia zakresu.
   */
  totals(): CoverageTotals {
    const totals: CoverageTotals = { files: 0, filesRead: 0, lines: 0, linesRead: 0 };
    for (const entry of this.entries.values()) {
      if (!entry.scope) continue;
      const read = count(entry.ranges);
      totals.files += 1;
      totals.lines += entry.lines;
      totals.linesRead += read;
      if (read >= entry.lines) totals.filesRead += 1;
    }
    return totals;
  }

  /** Pełne pokrycie: każdy wiersz każdego pliku zakresu został dostarczony. */
  complete(): boolean {
    const totals = this.totals();
    return totals.linesRead === totals.lines && totals.filesRead === totals.files;
  }

  /**
   * Wyznacza wykaz plików zakresu nieodczytanych w całości wraz z zakresami pozostającymi do odczytu.
   *
   * @returns Wykaz plików nieodczytanych w całości uporządkowany według ścieżki.
   */
  unread(): UnreadFile[] {
    const files: UnreadFile[] = [];
    for (const entry of this.entries.values()) {
      if (!entry.scope) continue;
      const ranges = complement(entry.ranges, entry.lines);
      if (ranges.length > 0) files.push({ path: entry.path, ranges, lines: count(ranges) });
    }
    return files.sort((a, b) => (a.path < b.path ? -1 : 1));
  }
}

/**
 * Wyznacza procent pokrycia zaokrąglony w dół do jednego miejsca po przecinku; wartość sto występuje
 * wyłącznie przy pełnym pokryciu.
 *
 * @param totals Miary pokrycia zakresu.
 * @returns Procent pokrycia w postaci tekstu.
 */
function percent(totals: CoverageTotals): string {
  if (totals.lines === 0 || totals.linesRead >= totals.lines) return totals.filesRead === totals.files ? "100" : "99.9";
  return (Math.floor((totals.linesRead * 1000) / totals.lines) / 10).toFixed(1);
}

/**
 * Składa zwięzły wykaz plików nieodczytanych w całości i ich zakresów, ograniczony do podanej liczby plików.
 *
 * @param files Wykaz plików nieodczytanych w całości.
 * @param limit Najwyższa liczba plików wymienionych wprost; pozostałe są zliczane.
 * @returns Tekstowy wykaz plików nieodczytanych w całości.
 */
function unreadText(files: readonly UnreadFile[], limit: number): string {
  const shown = files.slice(0, limit).map((file) => file.path + ": " + formatRanges(file.ranges));
  const rest = files.slice(limit);
  if (rest.length > 0) shown.push("… oraz plików " + rest.length + " (wierszy " + rest.reduce((sum, file) => sum + file.lines, 0) + ")");
  return shown.join("\n");
}

export { Ledger, mergeRanges, complement, formatRanges, percent, unreadText, count };
export type { Range, FileEntry, UnreadFile };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
