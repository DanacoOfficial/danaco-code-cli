// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { CoverageTotals } from "./types.ts";

/** Zakres wierszy liczony od 1, obustronnie domknięty. */
type Range = [number, number];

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

interface UnreadFile {
  path: string;
  ranges: Range[];
  lines: number;
}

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

/** Rejestr pokrycia odczytu: plik, odczytane zakresy wierszy, skrót treści. */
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

/** Procent pokrycia zaokrąglony w dół do jednego miejsca; 100 wyłącznie przy pełnym pokryciu. */
function percent(totals: CoverageTotals): string {
  if (totals.lines === 0 || totals.linesRead >= totals.lines) return totals.filesRead === totals.files ? "100" : "99.9";
  return (Math.floor((totals.linesRead * 1000) / totals.lines) / 10).toFixed(1);
}

/** Zwięzły wykaz nieodczytanych plików i zakresów, ograniczony do podanej liczby plików. */
function unreadText(files: readonly UnreadFile[], limit: number): string {
  const shown = files.slice(0, limit).map((file) => file.path + ": " + formatRanges(file.ranges));
  const rest = files.slice(limit);
  if (rest.length > 0) shown.push("… oraz plików " + rest.length + " (wierszy " + rest.reduce((sum, file) => sum + file.lines, 0) + ")");
  return shown.join("\n");
}

export { Ledger, mergeRanges, complement, formatRanges, percent, unreadText, count };
export type { Range, FileEntry, UnreadFile };
