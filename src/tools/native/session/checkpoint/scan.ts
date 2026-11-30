// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: skanowanie korzeni przestrzeni roboczej dla punktów kontrolnych Code CLI.
// Odpowiedzialność: moduł przeszukuje korzenie przestrzeni roboczej i wyznacza stan plików: skróty treści, prawa
// i rozmiary, z pamięcią skrótów pozwalającą pominąć ponowny odczyt niezmienionych plików.
// Zależności: moduł korzysta z modułu bezpieczeństwa oraz z modułów node:fs i node:path.

import { lstatSync, readFileSync, readdirSync, readlinkSync } from "node:fs";
import type { Stats } from "node:fs";
import { join, sep } from "node:path";
import { sha256 } from "../../safety/index.ts";

/** Typ dotyczy: stan jednego pliku albo dowiązania: skrót treści, prawa i rozmiar. */
interface Entry {
  kind: "file" | "link";
  hash: string;
  mode: number;
  size: number;
  /** Wartość `false` oznacza plik ponad limit rozmiaru, treść poza magazynem (znany tylko odcisk rozmiaru i czasu). */
  stored: boolean;
  /** Pole dotyczy: cel dowiązania symbolicznego. */
  target?: string;
}

/** Liczniki wpisów pominiętych przy skanowaniu: nieczytelnych (pole zachowuje nazwę `protected` dla zgodności zapisu punktów), ponad limit rozmiaru i pozostałych. */
interface Skipped {
  protected: number;
  large: number;
  overflow: boolean;
  /** Pole dotyczy: liczba wpisów pominiętych przez wykaz wykluczeń; brak w punktach starszego zapisu. */
  excluded?: number;
}

/** Wynik skanowania korzeni: pliki ze stanem oraz liczniki pominiętych wpisów. */
interface Scan {
  files: Map<string, Entry>;
  skipped: Skipped;
  /** Katalogi i pliki pominięte przez wykaz wykluczeń: ich stanu punkt nie zapisuje ani nie odtwarza. */
  excluded: string[];
  /** Puste katalogi korzeni. */
  empty: string[];
}

/** Wiersz pamięci skrótów: plik o tym samym rozmiarze i czasach nie jest czytany ponownie. */
interface StatRow {
  size: number;
  mtime: number;
  ctime: number;
  hash: string;
}

/** Odbiorca treści plików; `has` pozwala pominąć odczyt pliku już obecnego w magazynie. */
interface BlobSink {
  has(hash: string): boolean;
  put(hash: string, data: Uint8Array): void;
}

/** Typ dotyczy: opcje skanowania: wykluczone nazwy, katalogi pomijane w całości i pozostałe parametry. */
interface ScanOptions {
  exclude: ReadonlySet<string>;
  /** Pole dotyczy: katalogi pomijane w całości (katalog sesji leżący w korzeniu). */
  avoid: readonly string[];
  fileMaxBytes: number;
  maxFiles: number;
  cache: Map<string, StatRow>;
  sink?: BlobSink;
}

/** Człon ścieżki pomijany zawsze: wnętrze repozytorium zmieniają wyłącznie polecenia git. */
const REPOSITORY_SEGMENT = ".git";
const PERMISSION_BITS = 0o7777;

/**
 * Odczytuje atrybuty wpisu systemu plików bez podążania za dowiązaniami symbolicznymi.
 *
 * @param path Ścieżka wpisu.
 * @returns Atrybuty wpisu albo `null`, gdy wpis nie istnieje lub nie można go odczytać.
 */
function entryStat(path: string): Stats | null {
  try {
    return lstatSync(path);
  } catch {
    return null;
  }
}

/**
 * Porównuje dwa wpisy skanowania pod względem rodzaju, skrótu treści i praw.
 *
 * @param left Pierwszy wpis albo brak wpisu.
 * @param right Drugi wpis albo brak wpisu.
 * @returns `true`, gdy wpisy są równoważne albo oba są nieobecne.
 */
function sameEntry(left: Entry | null | undefined, right: Entry | null | undefined): boolean {
  if (left === null || left === undefined || right === null || right === undefined) return (left ?? null) === (right ?? null);
  return left.kind === right.kind && left.hash === right.hash && left.mode === right.mode;
}

function linkEntry(path: string, stat: Stats): Entry {
  const target = readlinkSync(path);
  return { kind: "link", hash: sha256("link:" + target), mode: stat.mode & PERMISSION_BITS, size: 0, stored: true, target };
}

function cachedHash(path: string, stat: Stats, options: ScanOptions): string | null {
  const row = options.cache.get(path);
  if (row === undefined || row.size !== stat.size || row.mtime !== stat.mtimeMs || row.ctime !== stat.ctimeMs) return null;
  return options.sink === undefined || options.sink.has(row.hash) ? row.hash : null;
}

function fileEntry(path: string, stat: Stats, options: ScanOptions): Entry {
  const mode = stat.mode & PERMISSION_BITS;
  if (stat.size > options.fileMaxBytes) return { kind: "file", hash: "stat:" + String(stat.size) + ":" + String(stat.mtimeMs), mode, size: stat.size, stored: false };
  const known = cachedHash(path, stat, options);
  if (known !== null) return { kind: "file", hash: known, mode, size: stat.size, stored: true };
  const data = readFileSync(path);
  const hash = sha256(data);
  options.cache.set(path, { size: stat.size, mtime: stat.mtimeMs, ctime: stat.ctimeMs, hash });
  options.sink?.put(hash, data);
  return { kind: "file", hash, mode, size: data.length, stored: true };
}

function visit(path: string, options: ScanOptions, scan: Scan): void {
  const stat = entryStat(path);
  if (stat === null || (!stat.isFile() && !stat.isSymbolicLink())) return;
  if (scan.files.size >= options.maxFiles) {
    scan.skipped.overflow = true;
    return;
  }
  try {
    const entry = stat.isSymbolicLink() ? linkEntry(path, stat) : fileEntry(path, stat, options);
    if (!entry.stored) scan.skipped.large += 1;
    scan.files.set(path, entry);
  } catch {
    scan.skipped.protected += 1;
  }
}

function walk(directory: string, options: ScanOptions, scan: Scan): void {
  let items;
  try {
    items = readdirSync(directory, { withFileTypes: true }).sort((left, right) => (left.name < right.name ? -1 : 1));
  } catch {
    return;
  }
  if (items.length === 0) scan.empty.push(directory);
  for (const item of items) {
    if (scan.skipped.overflow) return;
    const path = join(directory, item.name);
    if (item.name === REPOSITORY_SEGMENT || options.avoid.includes(path)) continue;
    if (options.exclude.has(item.name)) scan.excluded.push(path);
    else if (item.isDirectory()) walk(path, options, scan);
    else visit(path, options, scan);
  }
}

/** Odczytuje stan plików korzeni; z odbiorcą `sink` zapisuje treść plików nieobecnych w magazynie. */
function scanRoots(roots: readonly string[], options: ScanOptions): Scan {
  const scan: Scan = { files: new Map(), skipped: { protected: 0, large: 0, overflow: false }, excluded: [], empty: [] };
  for (const root of roots) walk(root, options, scan);
  scan.empty = scan.empty.filter((directory) => !roots.includes(directory));
  scan.skipped.excluded = scan.excluded.length;
  return scan;
}

/**
 * Wyznacza korzeń zawierający wskazaną ścieżkę.
 *
 * @param path Ścieżka bezwzględna.
 * @param roots Korzenie przestrzeni roboczej.
 * @returns Korzeń zawierający ścieżkę albo `null`, gdy żaden jej nie zawiera.
 */
function rootOf(path: string, roots: readonly string[]): string | null {
  return roots.find((root) => path.startsWith(root + sep)) ?? null;
}

export { scanRoots, sameEntry, entryStat, rootOf };
export type { Entry, Scan, Skipped, StatRow, BlobSink, ScanOptions };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
