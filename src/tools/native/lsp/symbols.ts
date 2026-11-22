// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: lsp/symbols (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł wyznacza definicje symboli pliku kodu z zarysu warstwy bezpieczeństwa:
//   ustala rodzaj symbolu, kontener, wiersz deklaracji, sygnaturę oraz widoczność zależnie od języka.
//   Moduł udostępnia też sprowadzanie rodzajów symboli protokołu serwera języka do rodzajów narzędzia
//   oraz budowę oceny dopasowania nazwy symbolu do zapytania w kilku trybach dopasowania.
// Zależności: zarys struktury kodu, rozpoznanie formatu struktury oraz typ elementu z sektora
//   bezpieczeństwa.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { outline, structureFormat } from "../safety/index.ts";
import type { Element } from "../safety/index.ts";

/** Definicja symbolu wyznaczona analizą lokalną albo przez serwer języka. */
interface CodeSymbol {
  name: string;
  kind: string;
  path: string;
  line: number;
  column: number;
  end_line: number;
  container: string;
  signature: string;
  exported: boolean;
}

/** Nazwy kanonicznych rodzajów symboli rozpoznawanych przez wyszukiwanie. */
const KINDS: readonly string[] = ["class", "function", "method", "variable", "constant", "interface", "type", "enum", "module", "struct", "field"];

const KIND_ALIASES: Readonly<Record<string, string>> = { member: "method", func: "function", def: "function", var: "variable", const: "constant", namespace: "module", package: "module", typedef: "type", trait: "interface", property: "field" };

/** Rodzaje symboli protokołu serwera języka (SymbolKind) sprowadzone do rodzajów narzędzia. */
const LSP_KINDS: Readonly<Record<number, string>> = { 2: "module", 3: "module", 4: "module", 5: "class", 6: "method", 7: "field", 8: "field", 9: "method", 10: "enum", 11: "interface", 12: "function", 13: "variable", 14: "constant", 22: "constant", 23: "struct", 26: "type" };

const KEYWORD_KINDS: readonly (readonly [RegExp, string])[] = [
  [/\binterface\b|\btrait\b|\bprotocol\b/, "interface"],
  [/\benum\b/, "enum"],
  [/\bstruct\b/, "struct"],
  [/\b(?:namespace|mod|module)\b/, "module"],
];

const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*|#(?!\s*define)|@|"""|''')/;
const SIGNATURE_MAX = 160;

/**
 * Sprowadza nazwę rodzaju symbolu do postaci znormalizowanej, stosując mapę synonimów rodzajów.
 *
 * @param kind Nazwa rodzaju symbolu do znormalizowania.
 * @returns Znormalizowana nazwa rodzaju; nazwa bez synonimu pozostaje w postaci małych liter.
 */
function normalizeKind(kind: string): string {
  const text = kind.trim().toLowerCase();
  return KIND_ALIASES[text] ?? text;
}

/**
 * Poprzedza znakiem ucieczki znaki o znaczeniu specjalnym w wyrażeniu regularnym.
 *
 * @param text Tekst, który ma zostać dopasowany dosłownie w wyrażeniu regularnym.
 * @returns Tekst z poprzedzonymi znakami specjalnymi, bezpieczny do użycia we wzorcu.
 */
function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function refineKind(element: Element, declaration: string, container: string): string {
  if (element.kind === "class" || element.kind === "type") {
    for (const [pattern, kind] of KEYWORD_KINDS) if (pattern.test(declaration)) return kind;
    return element.kind;
  }
  if (element.kind === "function") return container === "" ? "function" : "method";
  if (element.kind === "property") return "field";
  if (element.kind === "variable") return /^[A-Z][A-Z0-9_]*$/.test(element.name) ? "constant" : "variable";
  return element.kind;
}

const PRIVATE_MARK = /\b(?:private|protected|static)\b/;

function isExported(language: string, name: string, declaration: string, nested: boolean): boolean {
  switch (language) {
    case "typescript":
    case "javascript":
      return nested ? !/\bprivate\b|^\s*#/.test(declaration) : /\bexport\b/.test(declaration);
    case "python":
      return !name.startsWith("_");
    case "go":
      return /^[A-Z]/.test(name);
    case "rust":
      return /\bpub\b/.test(declaration);
    case "c":
    case "cpp":
      return !/\bstatic\b/.test(declaration);
    default:
      return !PRIVATE_MARK.test(declaration.replace(/\bstatic\b/, ""));
  }
}

function signatureOf(declaration: string): string {
  const text = declaration.trim().replace(/\s*[{:]\s*$/, "").replace(/\s+/g, " ");
  return text.length > SIGNATURE_MAX ? text.slice(0, SIGNATURE_MAX - 1) + "…" : text;
}

/** Wiersz deklaracji elementu: pierwszy wiersz z nazwą, który nie jest komentarzem ani dekoratorem. */
function declarationLine(element: Element, name: string, lines: readonly string[]): { line: number; column: number; text: string } {
  const word = new RegExp("(?<![\\w$])" + escapeRegExp(name) + "(?![\\w$])");
  for (let line = element.line; line <= Math.min(element.endLine, lines.length); line += 1) {
    const text = lines[line - 1] ?? "";
    const match = COMMENT_LINE.test(text) ? null : word.exec(text);
    if (match !== null) return { line, column: match.index + 1, text };
  }
  return { line: element.line, column: 1, text: lines[element.line - 1] ?? "" };
}

/**
 * Rozstrzyga, czy plik ma strukturę rozpoznawaną przez wyznaczanie symboli.
 *
 * @param path Ścieżka pliku poddawanego ocenie.
 * @returns Wartość `true`, gdy format struktury pliku to składnia nawiasowa albo wcięciowa języka Python.
 */
function canIndex(path: string): boolean {
  const format = structureFormat(path);
  return format === "braces" || format === "python";
}

/** Symbole pliku kodu z zarysu warstwy bezpieczeństwa: rodzaj, kontener, wiersz deklaracji, sygnatura, widoczność. */
function fileSymbols(path: string, text: string, language: string): CodeSymbol[] {
  if (!canIndex(path)) return [];
  const lines = text.split(/\r\n|\r|\n/);
  const symbols: CodeSymbol[] = [];
  for (const element of outline(path, text)) {
    const name = element.name.replace(/#\d+$/, "");
    if (name === "" || /^impl\b/.test(name)) continue;
    const qualified = element.path.replace(/#\d+$/, "");
    const container = qualified.endsWith("." + name) ? qualified.slice(0, -name.length - 1) : "";
    const declaration = declarationLine(element, name, lines);
    if (/^\s*impl\b/.test(declaration.text)) continue;
    symbols.push({
      name,
      kind: refineKind(element, declaration.text, container),
      path,
      line: declaration.line,
      column: declaration.column,
      end_line: element.endLine,
      container,
      signature: signatureOf(declaration.text),
      exported: isExported(language, name, declaration.text, container !== ""),
    });
  }
  return symbols;
}

/** Dzieli nazwę na słowa według camelCase, snake_case i myślników. */
function nameWords(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .filter((word) => word !== "")
    .map((word) => word.toLowerCase());
}

function isSubsequence(needle: string, haystack: string): boolean {
  let position = 0;
  for (const char of haystack) if (char === needle[position]) position += 1;
  return position >= needle.length;
}

function wordsMatch(queryWords: readonly string[], symbolWords: readonly string[]): boolean {
  let position = 0;
  for (const word of queryWords) {
    while (position < symbolWords.length && !(symbolWords[position] ?? "").startsWith(word)) position += 1;
    if (position >= symbolWords.length) return false;
    position += 1;
  }
  return queryWords.length > 0;
}

/** Tryb dopasowania nazwy symbolu do zapytania: podciąg, przedrostek, dokładny, wyrażenie regularne albo przybliżony. */
type MatchMode = "substring" | "prefix" | "exact" | "regex" | "fuzzy";

/** Buduje ocenę dopasowania nazwy: 0 oznacza brak, wyższa wartość lepsze dopasowanie. */
function nameMatcher(query: string, mode: MatchMode): (name: string) => number {
  const lower = query.toLowerCase();
  if (mode === "regex") {
    const pattern = new RegExp(query);
    return (name) => (pattern.test(name) ? (name === query ? 5 : 2) : 0);
  }
  const queryWords = nameWords(query);
  const compact = lower.replace(/[^a-z0-9]/g, "");
  return (name) => {
    const candidate = name.toLowerCase();
    if (name === query) return 6;
    if (candidate === lower) return 5;
    if (mode === "exact") return 0;
    if (candidate.startsWith(lower)) return 4;
    if (mode === "prefix") return 0;
    if (candidate.includes(lower)) return 3;
    if (mode === "substring") return 0;
    if (wordsMatch(queryWords, nameWords(name))) return 2;
    return compact !== "" && isSubsequence(compact, candidate.replace(/[^a-z0-9]/g, "")) ? 1 : 0;
  };
}

export { KINDS, LSP_KINDS, normalizeKind, escapeRegExp, canIndex, fileSymbols, nameWords, nameMatcher };
export type { CodeSymbol, MatchMode };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
