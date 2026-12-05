// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/safety/syntax.ts
// Responsibility:   moduł rozpoznaje język pliku oraz dzieli treść na strefy kodu, komentarza i łańcucha znakowego, maskuje treść niekodową, wyszukuje wystąpienia fragmentu z uwzględnieniem stref oraz wykonuje zamianę świadomą składni, ograniczoną do stref właściwych dla żądania.
// Dependencies:     moduł korzysta z operacji ścieżki modułu node:path oraz z prymitywów modułu text.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { basename, extname } from "node:path";
import { lineAt, lineStarts } from "./text.ts";

/** To rodzaj strefy treści: kod, komentarz albo łańcuch znakowy. */
type RegionKind = "code" | "comment" | "string";

/** Spójny fragment tekstu jednego rodzaju; strefy pokrywają cały tekst bez przerw. */
interface Region {
  start: number;
  end: number;
  kind: RegionKind;
}

interface LanguageSpec {
  line: readonly string[];
  block: readonly (readonly [string, string])[];
  quotes: string;
  triple: boolean;
  template: boolean;
  rawBacktick: boolean;
  multiline: boolean;
  hashAtWordStart: boolean;
  rustChars: boolean;
  /** Literał wyrażenia regularnego `/…/` jest strefą napisu. */
  regexLiteral: boolean;
  identifierExtra: string;
}

/** To parametry zamiany świadomej składni: szukany i zastępujący fragment, język oraz ograniczenie do stref i całego identyfikatora. */
interface AwareOptions {
  find: string;
  replace: string;
  language: string;
  /** Strefy, w których zamiana jest wykonywana. Domyślnie zamiana obejmuje wyłącznie kod. */
  regions?: readonly RegionKind[];
  /** To dopasowanie wyłącznie całego identyfikatora. Domyślnie `true`. */
  wholeIdentifier?: boolean;
}

/** Trafienie wyszukiwania świadomego składni: pozycja znakowa, wiersz oraz strefa, w której wystąpienie się znajduje. */
interface AwareHit {
  offset: number;
  line: number;
  region: RegionKind;
}

/** To wynik zamiany świadomej składni: treść po zamianie, liczba zamian, trafienia zamienione oraz trafienia pominięte poza strefami. */
interface AwareResult {
  text: string;
  count: number;
  hits: AwareHit[];
  /** Wystąpienia pominięte, bo leżą w strefie wyłączonej z zamiany. */
  skipped: AwareHit[];
}

const BASE: LanguageSpec = { line: [], block: [], quotes: "", triple: false, template: false, rawBacktick: false, multiline: true, hashAtWordStart: false, rustChars: false, regexLiteral: false, identifierExtra: "" };
const C_LIKE: LanguageSpec = { ...BASE, line: ["//"], block: [["/*", "*/"]], quotes: "\"'" };
const HASH: LanguageSpec = { ...BASE, line: ["#"], quotes: "\"'", hashAtWordStart: true };

const SPECS: Readonly<Record<string, LanguageSpec>> = {
  c: C_LIKE,
  javascript: { ...C_LIKE, template: true, regexLiteral: true },
  go: { ...C_LIKE, rawBacktick: true },
  rust: { ...C_LIKE, quotes: "\"", rustChars: true },
  php: { ...C_LIKE, line: ["//", "#"] },
  css: { ...C_LIKE, line: [], identifierExtra: "-" },
  scss: { ...C_LIKE, identifierExtra: "-" },
  python: { ...HASH, triple: true, hashAtWordStart: false },
  shell: HASH,
  config: { ...HASH, multiline: false },
  toml: { ...HASH, triple: true, multiline: false },
  sql: { ...BASE, line: ["--"], block: [["/*", "*/"]], quotes: "\"'" },
  lua: { ...BASE, line: ["--"], block: [["--[[", "]]"]], quotes: "\"'" },
  markup: { ...BASE, block: [["<!--", "-->"]] },
  text: BASE,
};

const EXTENSIONS: Readonly<Record<string, string>> = {
  ".ts": "javascript", ".tsx": "javascript", ".mts": "javascript", ".cts": "javascript", ".js": "javascript", ".jsx": "javascript", ".mjs": "javascript", ".cjs": "javascript",
  ".c": "c", ".h": "c", ".cc": "c", ".cpp": "c", ".cxx": "c", ".hpp": "c", ".java": "c", ".cs": "c", ".kt": "c", ".kts": "c", ".swift": "c", ".scala": "c", ".dart": "c", ".json5": "c", ".jsonc": "c",
  ".go": "go", ".rs": "rust", ".php": "php", ".css": "css", ".scss": "scss", ".less": "scss",
  ".py": "python", ".pyi": "python",
  ".sh": "shell", ".bash": "shell", ".zsh": "shell", ".rb": "shell", ".pl": "shell", ".r": "shell", ".ps1": "shell",
  ".yaml": "config", ".yml": "config", ".ini": "config", ".cfg": "config", ".conf": "config", ".env": "config", ".properties": "config",
  ".toml": "toml", ".sql": "sql", ".lua": "lua",
  ".md": "markup", ".markdown": "markup", ".html": "markup", ".htm": "markup", ".xml": "markup", ".svg": "markup", ".vue": "markup",
};

const BASENAMES: Readonly<Record<string, string>> = { dockerfile: "shell", makefile: "shell", "bunfig.toml": "toml" };

/** Rodzina składni pliku wyznaczona z rozszerzenia albo nazwy; nieznany plik ma rodzinę `text`. */
function languageOf(path: string): string {
  const name = basename(path).toLowerCase();
  return BASENAMES[name] ?? EXTENSIONS[extname(name)] ?? "text";
}

function specOf(language: string): LanguageSpec {
  return SPECS[language] ?? BASE;
}

/** Skaner stref jednego tekstu; `position` przesuwa się wyłącznie do przodu. */
class RegionScanner {
  readonly #text: string;
  readonly #spec: LanguageSpec;
  readonly #regions: Region[] = [];
  #position = 0;
  #codeFrom = 0;

  constructor(text: string, spec: LanguageSpec) {
    this.#text = text;
    this.#spec = spec;
  }

  scan(): Region[] {
    this.#code(false);
    this.#flushCode(this.#text.length);
    return this.#regions;
  }

  #push(start: number, end: number, kind: RegionKind): void {
    if (end <= start) return;
    const last = this.#regions[this.#regions.length - 1];
    if (last !== undefined && last.kind === kind && last.end === start) last.end = end;
    else this.#regions.push({ start, end, kind });
  }

  #flushCode(until: number): void {
    this.#push(this.#codeFrom, until, "code");
    this.#codeFrom = until;
  }

  #emit(start: number, end: number, kind: RegionKind): void {
    this.#flushCode(start);
    this.#push(start, end, kind);
    this.#position = end;
    this.#codeFrom = end;
  }

  /** Czyta kod do końca tekstu albo, w wyrażeniu szablonu, do zamykającej klamry. */
  #code(insideTemplate: boolean): void {
    let depth = 0;
    while (this.#position < this.#text.length) {
      if (this.#special()) continue;
      const char = this.#text.charAt(this.#position);
      if (insideTemplate && char === "{") depth += 1;
      if (insideTemplate && char === "}") {
        if (depth === 0) return;
        depth -= 1;
      }
      this.#position += 1;
    }
  }

  #special(): boolean {
    return this.#blockComment() || this.#lineComment() || this.#quoted() || this.#backtick() || this.#regexLiteral();
  }

  /** Literał wyrażenia regularnego: ukośnik w miejscu, w którym składnia oczekuje wyrażenia, do zamykającego ukośnika w tym samym wierszu. */
  #regexLiteral(): boolean {
    if (!this.#spec.regexLiteral || this.#text.charAt(this.#position) !== "/") return false;
    const before = this.#text.slice(Math.max(0, this.#position - 24), this.#position).trimEnd();
    if (before !== "" && !REGEX_PRECEDING.test(before) && !afterCondition(this.#text, this.#position)) return false;
    const end = regexEnd(this.#text, this.#position);
    if (end === -1) return false;
    this.#emit(this.#position, end, "string");
    return true;
  }

  #blockComment(): boolean {
    for (const [open, close] of this.#spec.block) {
      if (!this.#text.startsWith(open, this.#position)) continue;
      const found = this.#text.indexOf(close, this.#position + open.length);
      this.#emit(this.#position, found === -1 ? this.#text.length : found + close.length, "comment");
      return true;
    }
    return false;
  }

  #lineComment(): boolean {
    for (const marker of this.#spec.line) {
      if (!this.#text.startsWith(marker, this.#position)) continue;
      if (marker === "#" && this.#spec.hashAtWordStart && this.#position > 0 && !/\s/.test(this.#text.charAt(this.#position - 1))) continue;
      const found = this.#text.indexOf("\n", this.#position);
      this.#emit(this.#position, found === -1 ? this.#text.length : found, "comment");
      return true;
    }
    return false;
  }

  #quoted(): boolean {
    const char = this.#text.charAt(this.#position);
    if (this.#spec.rustChars && char === "'") return this.#rustChar();
    if (char === "" || !this.#spec.quotes.includes(char)) return false;
    const triple = char.repeat(3);
    if (this.#spec.triple && this.#text.startsWith(triple, this.#position)) {
      const found = this.#text.indexOf(triple, this.#position + 3);
      this.#emit(this.#position, found === -1 ? this.#text.length : found + 3, "string");
      return true;
    }
    this.#emit(this.#position, this.#stringEnd(char), "string");
    return true;
  }

  /** Literał znakowy Rust; apostrof czasu życia pozostaje kodem. */
  #rustChar(): boolean {
    const next = this.#text.charAt(this.#position + 1);
    const isChar = next === "\\" || this.#text.charAt(this.#position + 2) === "'";
    if (!isChar) return false;
    this.#emit(this.#position, this.#stringEnd("'"), "string");
    return true;
  }

  #stringEnd(quote: string): number {
    let index = this.#position + 1;
    while (index < this.#text.length) {
      const char = this.#text.charAt(index);
      if (char === "\\") index += 2;
      else if (char === quote) return index + 1;
      else if (char === "\n" && !this.#spec.multiline) return index;
      else index += 1;
    }
    return this.#text.length;
  }

  #backtick(): boolean {
    if (this.#text.charAt(this.#position) !== "`") return false;
    if (this.#spec.rawBacktick) {
      const found = this.#text.indexOf("`", this.#position + 1);
      this.#emit(this.#position, found === -1 ? this.#text.length : found + 1, "string");
      return true;
    }
    if (!this.#spec.template) return false;
    this.#template();
    return true;
  }

  /** Literał szablonowy: tekst jest napisem, a wyrażenia `${…}` są kodem. */
  #template(): void {
    let from = this.#position;
    let index = this.#position + 1;
    while (index < this.#text.length) {
      const char = this.#text.charAt(index);
      if (char === "\\") {
        index += 2;
      } else if (char === "`") {
        this.#emit(from, index + 1, "string");
        return;
      } else if (char === "$" && this.#text.charAt(index + 1) === "{") {
        this.#emit(from, index + 2, "string");
        this.#code(true);
        from = this.#position;
        index = this.#position + 1;
      } else {
        index += 1;
      }
    }
    this.#emit(from, this.#text.length, "string");
  }
}

/** Koniec kodu, po którym ukośnik otwiera literał wyrażenia regularnego, a nie jest dzieleniem. */
const REGEX_PRECEDING = /(?:[(,=:[!&|?{};+\-*%<>~^]|\b(?:return|typeof|case|in|of|delete|void|throw|new|instanceof|yield|await|else|do))$/;

const CONDITION_SCAN_MAX = 600;

/** Czy ukośnik stoi po nawiasie zamykającym warunek instrukcji (`if (…) /re/.test(x)`), gdzie składnia oczekuje wyrażenia. */
function afterCondition(text: string, position: number): boolean {
  let index = position - 1;
  while (index >= 0 && /\s/.test(text.charAt(index))) index -= 1;
  if (text.charAt(index) !== ")") return false;
  let depth = 0;
  for (const floor = Math.max(0, index - CONDITION_SCAN_MAX); index >= floor; index -= 1) {
    const char = text.charAt(index);
    if (char === ")") depth += 1;
    else if (char === "(" && (depth -= 1) === 0) return /\b(?:if|while|for|with)\s*$/.test(text.slice(Math.max(0, index - 12), index));
  }
  return false;
}

/** Pozycja za literałem wyrażenia regularnego (z flagami) albo -1, gdy ukośnik nie zamyka się w wierszu. */
function regexEnd(text: string, start: number): number {
  let inClass = false;
  for (let index = start + 1; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (char === "\n") return -1;
    if (char === "\\") index += 1;
    else if (char === "[") inClass = true;
    else if (char === "]") inClass = false;
    else if (char === "/" && !inClass) {
      let end = index + 1;
      while (/[a-z]/.test(text.charAt(end))) end += 1;
      return end;
    }
  }
  return -1;
}

/** Dzieli tekst na strefy kodu, komentarzy i napisów według rodziny składni. */
function scanRegions(text: string, language: string): Region[] {
  return new RegionScanner(text, specOf(language)).scan();
}

/** To rodzaj strefy zawierającej pozycję `offset`. */
function regionAt(regions: readonly Region[], offset: number): RegionKind {
  let low = 0;
  let high = regions.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const region = regions[middle] as Region;
    if (offset < region.start) high = middle - 1;
    else if (offset >= region.end) low = middle + 1;
    else return region.kind;
  }
  return "code";
}

/** Tekst tej samej długości, w którym komentarze i napisy są zastąpione spacjami (znaki nowego wiersza zostają). */
function maskNonCode(text: string, regions: readonly Region[]): string {
  const parts: string[] = [];
  for (const region of regions) {
    const part = text.slice(region.start, region.end);
    parts.push(region.kind === "code" ? part : part.replace(/[^\n]/g, " "));
  }
  return parts.join("");
}

function identifierPattern(language: string): RegExp {
  const extra = specOf(language).identifierExtra;
  return new RegExp("[\\p{L}\\p{N}_$" + extra + "]", "u");
}

function isWhole(text: string, offset: number, length: number, part: RegExp): boolean {
  const before = offset > 0 ? text.charAt(offset - 1) : "";
  const after = text.charAt(offset + length);
  return !(before !== "" && part.test(before)) && !(after !== "" && part.test(after));
}

/** Wystąpienia napisu z rodzajem strefy; `wholeIdentifier` odrzuca wystąpienia będące częścią dłuższego identyfikatora. */
function findOccurrences(text: string, find: string, language: string, wholeIdentifier = true): AwareHit[] {
  if (find === "") return [];
  const regions = scanRegions(text, language);
  const starts = lineStarts(text);
  const part = identifierPattern(language);
  const hits: AwareHit[] = [];
  for (let offset = text.indexOf(find); offset !== -1; offset = text.indexOf(find, offset + find.length)) {
    if (wholeIdentifier && !isWhole(text, offset, find.length, part)) continue;
    hits.push({ offset, line: lineAt(starts, offset), region: regionAt(regions, offset) });
  }
  return hits;
}

/** Zamiana świadoma składni: zmienia wystąpienia w wybranych strefach i wykazuje pominięte. */
function replaceAware(text: string, options: AwareOptions): AwareResult {
  const allowed = options.regions ?? ["code"];
  const all = findOccurrences(text, options.find, options.language, options.wholeIdentifier ?? true);
  const hits = all.filter((hit) => allowed.includes(hit.region));
  const skipped = all.filter((hit) => !allowed.includes(hit.region));
  const parts: string[] = [];
  let cursor = 0;
  for (const hit of hits) {
    parts.push(text.slice(cursor, hit.offset), options.replace);
    cursor = hit.offset + options.find.length;
  }
  parts.push(text.slice(cursor));
  return { text: parts.join(""), count: hits.length, hits, skipped };
}

export { languageOf, scanRegions, regionAt, maskNonCode, findOccurrences, replaceAware };
export type { RegionKind, Region, AwareOptions, AwareHit, AwareResult };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
