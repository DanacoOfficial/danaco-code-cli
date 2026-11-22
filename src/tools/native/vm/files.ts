// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: operacje na plikach lokalnych na potrzeby przesyłu do i z maszyn wirtualnych.
// Odpowiedzialność: moduł przechodzi drzewa katalogów, opisuje pliki ich rozmiarem i skrótem,
// dopasowuje ścieżki do wzorców glob, wyznacza wzorce wykluczeń na podstawie reguł kontroli wersji,
// wybiera pliki według reguł włączeń i wyłączeń oraz umieszcza i przenosi pliki między ścieżkami.
// Zależności: moduł korzysta z funkcji systemu plików środowiska wykonawczego, z typu ToolError
// rdzenia narzędzi oraz z funkcji skrótu modułu output.

import { copyFileSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { ToolError } from "../core/index.ts";
import { shortHash } from "./output.ts";

/** Opis pliku: ścieżka względna, rozmiar w bajtach oraz znacznik treści złożony z rozmiaru i skrótu. */
interface FileEntry {
  path: string;
  bytes: number;
  /** Znacznik treści: rozmiar i skrót. */
  mark: string;
}

/** Pliki zwykłe katalogu rekurencyjnie, bez dowiązań; limit liczby obejmuje wyłącznie pliki przyjęte przez `accept`. */
function walkFiles(root: string, limit: number, accept: (path: string) => boolean = () => true): string[] {
  const found: string[] = [];
  const pending = [""];
  while (pending.length > 0) {
    const relative = pending.pop() ?? "";
    for (const entry of readdirSync(join(root, relative), { withFileTypes: true })) {
      const path = relative === "" ? entry.name : relative + "/" + entry.name;
      if (entry.isDirectory()) pending.push(path);
      else if (entry.isFile() && accept(path)) found.push(path);
    }
    if (found.length > limit) throw new ToolError("too_many_files", "Katalog " + root + " ma ponad " + limit + " plików.", "Zawęź zakres polami include i exclude.");
  }
  return found.sort();
}

/**
 * Opisuje pojedynczy plik jego rozmiarem oraz znacznikiem treści.
 *
 * @param root Katalog bazowy, względem którego liczona jest ścieżka.
 * @param path Ścieżka pliku względem katalogu bazowego.
 * @returns Opis pliku z rozmiarem w bajtach oraz znacznikiem złożonym z rozmiaru i skrótu treści.
 */
function describeFile(root: string, path: string): FileEntry {
  const content = readFileSync(join(root, path));
  return { path, bytes: content.byteLength, mark: content.byteLength + ":" + shortHash(content) };
}

/**
 * Sprawdza, czy ścieżka pasuje do co najmniej jednego ze wzorców glob.
 *
 * @param patterns Wzorce glob do porównania.
 * @param path Ścieżka poddawana dopasowaniu.
 * @returns Prawda, gdy ścieżka pasuje do któregokolwiek wzorca.
 */
function matchesAny(patterns: readonly string[], path: string): boolean {
  return patterns.some((pattern) => new Bun.Glob(pattern).match(path));
}

/** Wzorce glob katalogu `.git` i pliku `.gitignore` katalogu głównego; negacje i komentarze są pomijane. */
function gitignorePatterns(root: string): string[] {
  const patterns = [".git/**", "**/.git/**"];
  let text: string;
  try {
    text = readFileSync(join(root, ".gitignore"), "utf8");
  } catch {
    return patterns;
  }
  for (const raw of text.split("\n")) {
    const line = raw.trim().replace(/\/$/, "");
    if (line === "" || line.startsWith("#") || line.startsWith("!")) continue;
    const anchored = line.startsWith("/") ? line.slice(1) : "**/" + line;
    patterns.push(anchored, anchored + "/**");
    if (!line.startsWith("/")) patterns.push(line, line + "/**");
  }
  return patterns;
}

/** Reguły wyboru plików: wzorce włączeń oraz wzorce wyłączeń. */
interface Selection {
  include: readonly string[];
  exclude: readonly string[];
}

/**
 * Wybiera ścieżki spełniające reguły włączeń i wyłączeń.
 *
 * @param paths Zbiór ścieżek wejściowych.
 * @param selection Reguły wyboru; pusta lista włączeń oznacza przyjęcie wszystkich ścieżek.
 * @returns Ścieżki objęte włączeniami i nieobjęte wyłączeniami.
 */
function selectFiles(paths: readonly string[], selection: Selection): string[] {
  return paths.filter((path) => (selection.include.length === 0 || matchesAny(selection.include, path)) && !matchesAny(selection.exclude, path));
}

/**
 * Umieszcza plik pod ścieżką docelową, tworząc brakujące katalogi nadrzędne.
 * Podejmuje próbę utworzenia dowiązania twardego, a przy jej niepowodzeniu kopiuje zawartość.
 *
 * @param source Ścieżka pliku źródłowego.
 * @param target Ścieżka docelowa.
 * @returns Nie zwraca wartości.
 * @throws Błąd systemu plików, gdy utworzenie katalogu lub kopiowanie zawiedzie.
 */
function placeFile(source: string, target: string): void {
  mkdirSync(dirname(target), { recursive: true });
  try {
    linkSync(source, target);
  } catch {
    copyFileSync(source, target);
  }
}

/**
 * Przenosi plik pod ścieżkę docelową, tworząc brakujące katalogi nadrzędne.
 * Podejmuje próbę zmiany nazwy, a przy jej niepowodzeniu kopiuje zawartość.
 *
 * @param source Ścieżka pliku źródłowego.
 * @param target Ścieżka docelowa.
 * @returns Nie zwraca wartości.
 * @throws Błąd systemu plików, gdy utworzenie katalogu lub kopiowanie zawiedzie.
 */
function moveFile(source: string, target: string): void {
  mkdirSync(dirname(target), { recursive: true });
  try {
    renameSync(source, target);
  } catch {
    copyFileSync(source, target);
  }
}

/**
 * Sprawdza, czy ścieżka wskazuje istniejący plik zwykły.
 *
 * @param path Ścieżka do sprawdzenia.
 * @returns Prawda, gdy ścieżka istnieje i jest plikiem zwykłym; w przeciwnym razie fałsz.
 */
function fileExists(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

export { walkFiles, describeFile, matchesAny, gitignorePatterns, selectFiles, placeFile, moveFile, fileExists };
export type { FileEntry, Selection };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
