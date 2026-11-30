// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: lsp/code/rename-edits (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł wyznacza położenie symbolu i składa zmiany tekstu dla zmiany nazwy. Lokalizuje
//   symbol z nazwy albo pozycji, przelicza zmiany serwera języka na pozycje znaków, rozpoznaje składowe
//   i dostępy do pól wyłączane z zamiany tekstowej, składa zmiany całego identyfikatora w wybranych
//   strefach składni, łączy zestawy zmian i stosuje je do treści pliku.
// Zależności: funkcje systemu plików i ścieżek środowiska wykonawczego, typ błędu narzędzia z sektora
//   rdzenia, operacje zarysu i wyszukiwania wystąpień z sektora bezpieczeństwa oraz typ zmiany tekstu
//   z modułu services warstwy operacji na kodzie.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { ToolError } from "../../core/index.ts";
import { findElement, findOccurrences, languageOf, lineAt, lineStarts, outline } from "../../safety/index.ts";
import type { RegionKind } from "../../safety/index.ts";
import type { LanguageTextEdit } from "./services.ts";

/** Zamiana fragmentu treści wyrażona pozycjami znaków; koniec wyłączny. */
interface OffsetEdit {
  start: number;
  end: number;
  text: string;
}

/** Zmiany jednego pliku w planie zmiany nazwy. */
interface FilePlan {
  path: string;
  edits: OffsetEdit[];
}

/** Położenie symbolu w pliku źródłowym. */
interface SymbolLocation {
  name: string;
  offset: number;
  line: number;
  column: number;
}

/** Wskazanie symbolu do lokalizacji: nazwa albo ścieżka kwalifikowana symbolu, albo pozycja w pliku wyrażona wierszem i kolumną. */
interface LocateInput {
  symbol?: string;
  line?: number;
  column?: number;
}

const IDENTIFIER_PART = /[\p{L}\p{N}_$]/u;
const IDENTIFIER = /^[\p{L}_$][\p{L}\p{N}_$]*$/u;
const FAMILIES: readonly (readonly string[])[] = [
  [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"],
  [".py", ".pyi"],
  [".c", ".h", ".cc", ".cpp", ".cxx", ".hpp"],
  [".kt", ".kts"],
  [".sh", ".bash", ".zsh"],
];
const ROOT_MARKERS = [".git", "package.json", "pyproject.toml", "go.mod", "Cargo.toml"];
const ROOT_LEVELS_MAX = 16;

/**
 * Rozstrzyga, czy tekst jest poprawnym identyfikatorem programistycznym.
 *
 * @param name Tekst poddawany ocenie.
 * @returns Wartość `true`, gdy tekst spełnia zasady budowy identyfikatora, w przeciwnym razie `false`.
 */
function isIdentifier(name: string): boolean {
  return IDENTIFIER.test(name);
}

/** Czy dwa pliki należą do tej samej rodziny języka (wspólna przestrzeń nazw w zamianie tekstowej). */
function sameFamily(left: string, right: string): boolean {
  const a = extname(left).toLowerCase();
  const b = extname(right).toLowerCase();
  return a === b || FAMILIES.some((family) => family.includes(a) && family.includes(b));
}

/** Najbliższy katalog nadrzędny ze znacznikiem projektu; repozytorium git ma pierwszeństwo przed manifestem. */
function projectRoot(start: string): string {
  let manifest: string | null = null;
  let current = start;
  for (let level = 0; level < ROOT_LEVELS_MAX; level += 1) {
    if (existsSync(join(current, ".git"))) return current;
    if (manifest === null && ROOT_MARKERS.some((marker) => existsSync(join(current, marker)))) manifest = current;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return manifest ?? start;
}

function identifierAt(text: string, offset: number): { start: number; name: string } | null {
  let start = Math.min(Math.max(offset, 0), text.length);
  let end = start;
  while (start > 0 && IDENTIFIER_PART.test(text.charAt(start - 1))) start -= 1;
  while (end < text.length && IDENTIFIER_PART.test(text.charAt(end))) end += 1;
  return end > start ? { start, name: text.slice(start, end) } : null;
}

function locationAt(text: string, offset: number, name: string): SymbolLocation {
  const starts = lineStarts(text);
  const line = lineAt(starts, offset);
  return { name, offset, line, column: offset - (starts[line - 1] ?? 0) + 1 };
}

function locateByPosition(text: string, line: number, column: number): SymbolLocation {
  const starts = lineStarts(text);
  const lineStart = starts[line - 1];
  if (lineStart === undefined) throw new ToolError("invalid_argument", "Plik nie ma wiersza " + String(line) + ".");
  const found = identifierAt(text, lineStart + column - 1);
  if (found === null) throw new ToolError("no_symbol", "Brak identyfikatora w wierszu " + String(line) + ", kolumnie " + String(column) + ".", "Wskaż symbol parametrem symbol albo popraw pozycję.");
  return locationAt(text, found.start, found.name);
}

/** Wyznacza pozycję nazwy symbolu wewnątrz elementu wskazanego ścieżką kwalifikowaną albo nazwą. */
function locateByName(path: string, text: string, symbol: string): SymbolLocation {
  const elements = outline(path, text);
  const name = (symbol.split(".").pop() ?? symbol).replace(/#\d+$/, "");
  const hits = findOccurrences(text, name, languageOf(path), true).filter((hit) => hit.region === "code");
  const range = elements.length === 0 ? { start: 0, end: text.length } : findElement(elements, symbol);
  const hit = hits.find((item) => item.offset >= range.start && item.offset < range.end);
  if (hit === undefined) throw new ToolError("no_symbol", "Brak symbolu " + symbol + " w pliku " + path + ".", "Podaj line i column albo popraw nazwę.");
  return locationAt(text, hit.offset, name);
}

/** Położenie symbolu z nazwy (`symbol`) albo z pozycji (`line`, `column`). */
function locateSymbol(path: string, text: string, input: LocateInput): SymbolLocation {
  if (input.symbol !== undefined) return locateByName(path, text, input.symbol);
  if (input.line !== undefined) return locateByPosition(text, input.line, input.column ?? 1);
  throw new ToolError("invalid_argument", "Brak wskazania symbolu.", "Podaj symbol albo line i column.");
}

function offsetOf(starts: readonly number[], text: string, line: number, column: number, path: string): number {
  const start = starts[line - 1];
  if (start === undefined || column < 1) throw new ToolError("invalid_edit", "Serwer języka wskazał pozycję poza plikiem " + path + " (wiersz " + String(line) + ").");
  return Math.min(start + column - 1, text.length);
}

/** Układa zmiany rosnąco i odrzuca zestaw z zachodzącymi na siebie zakresami. */
function normalized(edits: readonly OffsetEdit[], path: string): OffsetEdit[] {
  const sorted = [...edits].sort((left, right) => left.start - right.start || left.end - right.end);
  const unique = sorted.filter((edit, index) => index === 0 || edit.start !== sorted[index - 1]?.start || edit.end !== sorted[index - 1]?.end || edit.text !== sorted[index - 1]?.text);
  for (let index = 1; index < unique.length; index += 1) {
    if ((unique[index]?.start ?? 0) < (unique[index - 1]?.end ?? 0)) throw new ToolError("invalid_edit", "Zmiany w pliku " + path + " zachodzą na siebie.");
  }
  return unique;
}

/** Przelicza zmiany serwera języka jednego pliku na pozycje znaków. */
function toOffsetEdits(path: string, text: string, edits: readonly LanguageTextEdit[]): OffsetEdit[] {
  const starts = lineStarts(text);
  const converted = edits.map((edit) => ({ start: offsetOf(starts, text, edit.line, edit.column, path), end: offsetOf(starts, text, edit.endLine, edit.endColumn, path), text: edit.newText }));
  if (converted.some((edit) => edit.end < edit.start)) throw new ToolError("invalid_edit", "Serwer języka wskazał odwrócony zakres w pliku " + path + ".");
  return normalized(converted, path);
}

/** Czy symbol jest składową (metoda, pole): jego odwołania mają wtedy postać dostępu przez kropkę. */
function isMember(path: string, text: string, location: SymbolLocation): boolean {
  const defined = outline(path, text).find((element) => element.name === location.name && element.start <= location.offset && location.offset < element.end);
  return defined === undefined ? /(?:\.|->|::)\s*$/.test(text.slice(Math.max(0, location.offset - 40), location.offset)) : defined.path.includes(".");
}

const NAMESPACE_IMPORTS = [/\bimport\s+\*\s+as\s+([\p{L}\p{N}_$]+)/gu, /\b(?:const|let|var)\s+([\p{L}\p{N}_$]+)\s*=\s*(?:await\s+import|require)\s*\(/gu, /^[ \t]*import\s+[\w.]*?(\w+)[ \t]*$/gm, /\bas\s+(\w+)/g, /^[ \t]*from\s+\S+\s+import\s+(\w+)/gm];

/** Nazwy, pod którymi plik sprowadza całe moduły: `nazwa.symbol` jest wtedy odwołaniem do symbolu, a nie polem danych. */
function namespacesOf(text: string): Set<string> {
  return new Set(NAMESPACE_IMPORTS.flatMap((pattern) => [...text.matchAll(pattern)].map((match) => match[1] ?? "")));
}

/**
 * Pozycje nazwy, które w kodzie są dostępem do pola obiektu (`body.nazwa`) albo kluczem literału (`{ nazwa: … }`):
 * dla symbolu niebędącego składową to inne nazwy, których analiza tekstowa nie zamienia.
 */
function fieldUses(path: string, text: string, name: string): number[] {
  const namespaces = namespacesOf(text);
  return findOccurrences(text, name, languageOf(path), true)
    .filter((hit) => {
      if (hit.region !== "code") return false;
      const before = text.slice(Math.max(0, hit.offset - 80), hit.offset);
      const access = /([\p{L}\p{N}_$]*)[)\]]?\s*(?:\?\.|\.|->|::)\s*$/u.exec(before);
      if (access !== null) return !namespaces.has(access[1] ?? "");
      return /^\s*:(?!:)/.test(text.slice(hit.offset + name.length, hit.offset + name.length + 20)) && /[{,]\s*$/.test(before);
    })
    .map((hit) => hit.offset);
}

/** Zamiany całego identyfikatora w wybranych strefach składni; `skipped` to pozycje wyłączone z zamiany. */
function identifierEdits(path: string, text: string, oldName: string, newName: string, regions: ReadonlySet<RegionKind>, skipped: readonly number[] = []): OffsetEdit[] {
  return findOccurrences(text, oldName, languageOf(path), true).filter((hit) => regions.has(hit.region) && !skipped.includes(hit.offset)).map((hit) => ({ start: hit.offset, end: hit.offset + oldName.length, text: newName }));
}

/** Dołącza zmiany dodatkowe, które nie zachodzą na zmiany podstawowe. */
function mergeEdits(base: readonly OffsetEdit[], extra: readonly OffsetEdit[], path: string): OffsetEdit[] {
  const free = extra.filter((edit) => !base.some((other) => edit.start < other.end && other.start < edit.end));
  return normalized([...base, ...free], path);
}

/** Stosuje zmiany uporządkowane rosnąco i zwraca nową treść. */
function applyEdits(text: string, edits: readonly OffsetEdit[]): string {
  const parts: string[] = [];
  let cursor = 0;
  for (const edit of edits) {
    parts.push(text.slice(cursor, edit.start), edit.text);
    cursor = edit.end;
  }
  parts.push(text.slice(cursor));
  return parts.join("");
}

export { isIdentifier, sameFamily, projectRoot, locateSymbol, toOffsetEdits, identifierEdits, mergeEdits, applyEdits, isMember, fieldUses };
export type { OffsetEdit, FilePlan, SymbolLocation, LocateInput };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
