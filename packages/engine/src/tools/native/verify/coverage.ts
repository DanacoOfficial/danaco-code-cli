// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/verify/coverage.ts
// Responsibility:   Moduł coverage.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: weryfikacja — odczyt i agregacja raportów pokrycia.
 *
 * Moduł rozpoznaje i parsuje raporty pokrycia testami w formatach LCOV, profilu pokrycia Go oraz
 * Cobertura XML, sprowadzając nazwy plików do ścieżek względem katalogu projektu. Na podstawie
 * danych pokrycia wyznacza sumy zbiorcze, pokrycie pojedynczego pliku, podzbiór plików krytycznych
 * oraz pliki, których pokrycie spadło względem punktu odniesienia.
 *
 * Zależności: moduł systemu plików i ścieżek środowiska wykonawczego oraz moduł wspólny programu.
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco Official; wszelkie prawa zastrzeżone.
 */

import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { matchesAny } from "./common.ts";

/** Pokrycie pojedynczego pliku: ścieżka względna, liczba wierszy objętych pomiarem i liczba wierszy trafionych. */
interface FileCoverage {
  file: string;
  found: number;
  hit: number;
}

/** Zbiorcze pokrycie zestawu plików: liczba plików, sumy wierszy oraz wynikowy udział procentowy. */
interface CoverageTotals {
  files: number;
  found: number;
  hit: number;
  percent: number;
}

/** Udział procentowy wierszy trafionych wśród wierszy objętych pomiarem; zbiór pusty traktowany jest jako pełne pokrycie. */
function ratio(hit: number, found: number): number {
  return found === 0 ? 100 : Math.round((hit / found) * 10_000) / 100;
}

function normalizeFile(file: string, dir: string): string {
  const local = isAbsolute(file) && (file === dir || file.startsWith(dir + sep)) ? relative(dir, file) : file;
  return local.split(sep).join("/").replace(/^\.\//, "");
}

function merge(files: Map<string, FileCoverage>, file: string, found: number, hit: number): void {
  const known = files.get(file);
  if (known === undefined) files.set(file, { file, found, hit });
  else {
    known.found += found;
    known.hit += hit;
  }
}

/** Czyta raport LCOV: wiersze `DA`, a przy ich braku sumy `LF` i `LH`. */
function parseLcov(text: string, dir: string): FileCoverage[] {
  const files = new Map<string, FileCoverage>();
  let file = "";
  let lines = new Map<string, number>();
  let totals = { found: 0, hit: 0 };
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("SF:")) {
      file = normalizeFile(line.slice(3), dir);
      lines = new Map();
      totals = { found: 0, hit: 0 };
    } else if (line.startsWith("DA:")) {
      const [number, count] = line.slice(3).split(",");
      if (number !== undefined) lines.set(number, Math.max(lines.get(number) ?? 0, Number(count ?? "0")));
    } else if (line.startsWith("LF:")) totals.found = Number(line.slice(3));
    else if (line.startsWith("LH:")) totals.hit = Number(line.slice(3));
    else if (line === "end_of_record" && file !== "") {
      if (lines.size > 0) merge(files, file, lines.size, [...lines.values()].filter((count) => count > 0).length);
      else merge(files, file, totals.found, totals.hit);
      file = "";
    }
  }
  return [...files.values()];
}

/** Ścieżka modułu Go z pliku `go.mod` katalogu projektu zakończona ukośnikiem albo pusty napis. */
function goModulePrefix(dir: string): string {
  const path = join(dir, "go.mod");
  const name = existsSync(path) ? /^module\s+(\S+)/m.exec(readFileSync(path, "utf8"))?.[1] : undefined;
  return name === undefined ? "" : name + "/";
}

/**
 * Czyta profil `go test -coverprofile`; bloki powtórzone między pakietami liczone są raz, a ścieżki
 * importu są sprowadzane do ścieżek względem katalogu projektu.
 */
function parseGoProfile(text: string, dir: string): FileCoverage[] {
  const prefix = goModulePrefix(dir);
  const local = (file: string): string => (prefix !== "" && file.startsWith(prefix) ? file.slice(prefix.length) : normalizeFile(file, dir));
  const blocks = new Map<string, { file: string; statements: number; count: number }>();
  for (const line of text.split("\n")) {
    const match = /^(.+):(\d+\.\d+,\d+\.\d+) (\d+) (\d+)$/.exec(line.trim());
    if (match === null) continue;
    const key = (match[1] as string) + ":" + (match[2] as string);
    const known = blocks.get(key);
    const count = Number(match[4]);
    if (known === undefined) blocks.set(key, { file: local(match[1] as string), statements: Number(match[3]), count });
    else known.count = Math.max(known.count, count);
  }
  const files = new Map<string, FileCoverage>();
  for (const block of blocks.values()) merge(files, block.file, block.statements, block.count > 0 ? block.statements : 0);
  return [...files.values()];
}

/** Czyta raport Cobertura XML (`coverage.xml`). */
function parseCobertura(text: string, dir: string): FileCoverage[] {
  const files = new Map<string, Map<string, number>>();
  let current: Map<string, number> | null = null;
  for (const match of text.matchAll(/<class\b[^>]*?\bfilename="([^"]*)"|<line\b[^>]*?\/?>|<\/class>/g)) {
    const tag = match[0];
    if (tag.startsWith("<class")) {
      const file = normalizeFile(match[1] ?? "", dir);
      current = files.get(file) ?? new Map<string, number>();
      files.set(file, current);
    } else if (tag === "</class>") current = null;
    else if (current !== null) {
      const number = /\bnumber="(\d+)"/.exec(tag)?.[1];
      const hits = Number(/\bhits="(\d+)"/.exec(tag)?.[1] ?? "0");
      if (number !== undefined) current.set(number, Math.max(current.get(number) ?? 0, hits));
    }
  }
  return [...files.entries()].map(([file, lines]) => ({ file, found: lines.size, hit: [...lines.values()].filter((hits) => hits > 0).length }));
}

/** Rozpoznaje format raportu pokrycia po treści: profil Go, Cobertura XML albo LCOV. */
function parseCoverage(text: string, dir: string): FileCoverage[] {
  const start = text.trimStart();
  if (start.startsWith("mode:")) return parseGoProfile(text, dir);
  if (start.startsWith("<")) return parseCobertura(text, dir);
  return parseLcov(text, dir);
}

/** Sumuje pokrycie zestawu plików w pojedynczy zbiorczy wynik pokrycia. */
function totalsOf(files: readonly FileCoverage[]): CoverageTotals {
  let found = 0;
  let hit = 0;
  for (const file of files) {
    found += file.found;
    hit += file.hit;
  }
  return { files: files.length, found, hit, percent: ratio(hit, found) };
}

/** Podzbiór plików, których ścieżka pasuje do któregokolwiek ze wzorców ścieżek krytycznych; pusty zbiór wzorców daje zbiór pusty. */
function criticalFiles(files: readonly FileCoverage[], globs: readonly string[]): FileCoverage[] {
  return globs.length === 0 ? [] : files.filter((file) => matchesAny(file.file, globs));
}

/** Udział procentowy pokrycia pojedynczego pliku. */
function filePercent(file: FileCoverage): number {
  return ratio(file.hit, file.found);
}

/** Pliki, których pokrycie spadło względem punktu odniesienia o więcej niż limit punktów. */
function fileDrops(current: readonly FileCoverage[], baseline: readonly FileCoverage[], limit: number): Array<{ file: string; before: number; after: number }> {
  const before = new Map(baseline.map((file) => [file.file, filePercent(file)]));
  const drops: Array<{ file: string; before: number; after: number }> = [];
  for (const file of current) {
    const earlier = before.get(file.file);
    const after = filePercent(file);
    if (earlier !== undefined && earlier - after > limit) drops.push({ file: file.file, before: earlier, after });
  }
  return drops.sort((left, right) => right.before - right.after - (left.before - left.after));
}

export { parseLcov, parseGoProfile, parseCobertura, parseCoverage, totalsOf, criticalFiles, filePercent, fileDrops, ratio };
export type { FileCoverage, CoverageTotals };

/*
 * (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
 * Licencja własnościowa Danaco Official; redystrybucja, modyfikacja i użycie poza warunkami licencji są zabronione.
 * Kontakt wsparcia: support@danaco-group.pl.
 * Koniec pliku.
 */

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
