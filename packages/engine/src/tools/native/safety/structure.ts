// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/safety/structure.ts
// Responsibility:   moduł rozpoznaje format strukturalny pliku oraz buduje konspekt jego elementów (między innymi funkcji, klas, typów i kluczy), wyszukuje element po nazwie, wyznacza element obejmujący pozycję oraz zbiór elementów w zakresie wierszy, a także opisuje element tekstem oraz zgłasza błąd składni dokumentu JSON.
// Dependencies:     moduł korzysta z operacji ścieżki modułu node:path, z typu błędu narzędzia rdzenia oraz z prymitywów modułów syntax i text.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { basename, extname } from "node:path";
import { ToolError } from "../core/index.ts";
import { languageOf, maskNonCode, scanRegions, regionAt } from "./syntax.ts";
import type { Region } from "./syntax.ts";
import { indentOf, lineAt, lineStarts } from "./text.ts";

/** To rodzaj elementu strukturalnego: funkcja, metoda, klasa, typ, zmienna, właściwość, klucz, pozycja, tablica albo sekcja. */
type ElementKind = "function" | "method" | "class" | "type" | "variable" | "property" | "key" | "item" | "table" | "section";
/** To rozpoznany format strukturalny pliku: nawiasy klamrowe, składnia wcięciowa, JSON, YAML, TOML albo Markdown. */
type StructureFormat = "braces" | "python" | "json" | "yaml" | "toml" | "markdown";

/** To element strukturalny pliku z granicami wyznaczonymi przez narzędzie. */
interface Element {
  kind: ElementKind;
  name: string;
  /** To ścieżka kwalifikowana, unikalna w pliku (`Klasa.metoda`, `a.b[0].c`, `Tytuł > Podtytuł`). */
  path: string;
  start: number;
  end: number;
  line: number;
  endLine: number;
  /** To indeks elementu nadrzędnego w wykazie albo -1. */
  parent: number;
  depth: number;
}

interface Raw {
  kind: ElementKind;
  name: string;
  start: number;
  end: number;
  children: Raw[];
  qualifier?: string;
  /** To nazwa używana w ścieżkach elementów podrzędnych zamiast nazwy własnej (blok `impl`). */
  scope?: string;
}

interface Statement {
  start: number;
  block: number;
  blockEnd: number;
  end: number;
}

/** To błąd składni JSON z pozycją w tekście. */
class JsonSyntaxError extends Error {
  readonly offset: number;

  constructor(offset: number, message: string) {
    super(message);
    this.name = "JsonSyntaxError";
    this.offset = offset;
  }
}

const FORMATS: Readonly<Record<string, StructureFormat>> = {
  ".json": "json", ".ipynb": "json", ".yaml": "yaml", ".yml": "yaml", ".toml": "toml", ".md": "markdown", ".markdown": "markdown", ".py": "python", ".pyi": "python",
};
const BRACE_LANGUAGES: readonly string[] = ["javascript", "c", "go", "rust", "php"];
const BRACE_EXTRA: readonly string[] = [".sh", ".bash", ".zsh"];

const MODIFIER_WORDS: readonly string[] = ["export", "default", "declare", "public", "private", "protected", "internal", "abstract", "final", "sealed", "static", "partial", "open", "data", "inline", "unsafe", "async", "override", "suspend", "extern", "readonly", "virtual"];
const MODIFIERS = MODIFIER_WORDS.join("|") + "|pub(?:\\([a-z: ]*\\))?";
const TYPE_PATTERN = new RegExp("^(?:(?:" + MODIFIERS + ")\\s+)*(class|interface|enum|struct|trait|namespace|module|mod|object|union|record|protocol|extension|impl|type)\\s+(.+)$");
const FUNCTION_PATTERN = new RegExp("^(?:(?:" + MODIFIERS + "|const)\\s+)*(?:function\\b\\s*\\*?|fn\\b|func\\b|fun\\b|def\\b|sub\\b)\\s*(?:\\(\\s*(?:\\w+\\s+)?\\*?\\s*([\\w.]+)\\s*\\)\\s*)?(?:([A-Za-z_$][\\w$]*)\\.)?([A-Za-z_$][\\w$]*)");
const VARIABLE_PATTERN = new RegExp("^(?:(?:" + MODIFIERS + ")\\s+)*(?:const|let|var|val)\\s+(?:mut\\s+)?([A-Za-z_$][\\w$]*)(.*)$");
const ARROW_PATTERN = /=\s*(?:async\s+)?(?:function\b|(?:\([^)]*\)|[\w$]+)\s*(?::[^=>]+)?=>)/;
const CALLABLE_PATTERN = /([A-Za-z_$~#][\w$]*)\s*(?:<[^<>()]*>)?\s*\(/;
const PROPERTY_PATTERN = new RegExp("^(?:(?:" + MODIFIERS + ")\\s+)*([A-Za-z_$#][\\w$]*)\\s*[?!]?\\s*(?::|=[^=>]|;|$)");
const FIELD_PATTERN = /([A-Za-z_$][\w$]*)\s*(?:=[^=]|;)/;
const CONTROL = new Set("if for while switch catch return else do try with synchronized using lock foreach when match loop unless until function new throw await yield typeof sizeof defer go select case import super this extends implements".split(" "));
const RESERVED = new Set([...CONTROL, ...MODIFIER_WORDS]);
const RECURSE_CLASS = new Set(["class", "interface", "trait", "impl", "object", "extension", "protocol", "record", "struct"]);
/** Słowa deklaracji wewnątrz struktury o składowych w osobnych wierszach (Swift, Go); ich brak oznacza pola oddzielone przecinkami. */
const DECLARATION_WORD = /\b(?:var|let|func|fn|init|def|case)\b/;
/** Funkcja C zwracająca strukturę (`struct node *make(void)`): słowo `struct` należy do typu zwracanego. */
const RETURNED_RECORD = /^(?:struct|enum|union) [A-Za-z_]\w*[\s*&]+[A-Za-z_]\w*\s*\(/;
const RECURSE_TOP = new Set(["namespace", "module", "mod"]);
const NEWLINE_CONTINUES = /(?:[,=+\-*/%&|^.\\]|=>)$/;
const NEXT_CONTINUES = /^(?:[{.?:|&=)\],]|(?:extends|implements|where|throws|with)\b)/;
const AFTER_BLOCK_CONTINUES = /^(?:[,.:?)\]=+\-*/|&]|(?:else|catch|finally)\b)/;

/** Format struktury pliku albo `null`, gdy narzędzie nie wyznacza w nim elementów. */
function structureFormat(path: string): StructureFormat | null {
  const extension = extname(basename(path).toLowerCase());
  const known = FORMATS[extension];
  if (known !== undefined) return known;
  return BRACE_EXTRA.includes(extension) || BRACE_LANGUAGES.includes(languageOf(path)) ? "braces" : null;
}

function skipSpace(code: string, from: number, to: number): number {
  let index = from;
  while (index < to && /\s/.test(code.charAt(index))) index += 1;
  return index;
}

function matchBrace(code: string, open: number, to: number): number {
  let depth = 0;
  for (let index = open; index < to; index += 1) {
    const char = code.charAt(index);
    if (char === "{") depth += 1;
    else if (char === "}" && (depth -= 1) === 0) return index;
  }
  return to;
}

/** Wiersz z samym typem zwracanym (C, C++): deklaracja funkcji ma nazwę w następnym wierszu. */
const TYPE_ONLY_LINE = /^(?!(?:import|package|use|using|return|export|from|goto|throw|new|delete|namespace|module|typedef|case|default|else|do)\b)(?:[A-Za-z_][\w:]*(?:<[^<>]*>)?[\s*&]+)*[A-Za-z_][\w:]*(?:<[^<>]*>)?[\s*&]*$/;
const NAME_WITH_PARAMETERS = /^[*&\s]*[A-Za-z_~][\w:]*\s*\([^;{}]*\)[^;{}=]*\{/;

function endsAtNewline(code: string, from: number, index: number, to: number): boolean {
  const line = code.slice(from, index).trimEnd();
  if (NEWLINE_CONTINUES.test(line)) return false;
  const next = skipSpace(code, index, to);
  if (next >= to) return true;
  if (TYPE_ONLY_LINE.test(line) && NAME_WITH_PARAMETERS.test(code.slice(next, Math.min(to, next + 400)))) return false;
  return !NEXT_CONTINUES.test(code.slice(next, next + 12));
}

/** Koniec instrukcji po zamknięciu bloku albo -1, gdy instrukcja trwa dalej. */
function endAfterBlock(code: string, close: number, to: number): number {
  const next = skipSpace(code, close + 1, to);
  if (next < to && code.charAt(next) === ";") return next + 1;
  if (next < to && AFTER_BLOCK_CONTINUES.test(code.slice(next, next + 8))) return -1;
  return Math.min(close + 1, to);
}

const PAREN_DELTA: Readonly<Record<string, number>> = { "(": 1, "[": 1, ")": -1, "]": -1 };

/**
 * Koniec instrukcji po bloku otwartym na pozycji `open` albo -1, gdy instrukcja trwa dalej.
 * Klamra po dwukropku przed pierwszym blokiem jest literałem typu (typ zwracany, adnotacja), a nie blokiem instrukcji.
 */
function blockEnd(code: string, statement: Statement, open: number, close: number, to: number): number {
  if (statement.block === -1 && /:\s*$/.test(code.slice(statement.start, open))) return -1;
  if (statement.block === -1) Object.assign(statement, { block: open, blockEnd: close });
  return endAfterBlock(code, close, to);
}

/** Czyta jedną instrukcję poziomu deklaracji z tekstu bez komentarzy i napisów. */
function readStatement(code: string, from: number, to: number): Statement {
  const statement: Statement = { start: from, block: -1, blockEnd: -1, end: to };
  let paren = 0;
  for (let index = from; index < to; index += 1) {
    const char = code.charAt(index);
    if (char === "{") {
      const close = matchBrace(code, index, to);
      const end = paren === 0 ? blockEnd(code, statement, index, close, to) : -1;
      index = close;
      if (end !== -1) return { ...statement, end };
    } else if (paren === 0 && (char === ";" || (char === "\n" && endsAtNewline(code, from, index, to)))) {
      return { ...statement, end: char === ";" ? index + 1 : index };
    } else {
      paren = Math.max(0, paren + (PAREN_DELTA[char] ?? 0));
    }
  }
  return statement;
}

/** To pozycja za nawiasem zamykającym dla nawiasu otwartego na pozycji `open`. */
function balancedEnd(text: string, open: number, opening: string, closing: string): number {
  let depth = 0;
  for (let index = open; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (char === opening) depth += 1;
    else if (char === closing && (depth -= 1) === 0) return index + 1;
  }
  return text.length;
}

/** Usuwa z początku nagłówka dekoratory (`@nazwa(…)`) i atrybuty (`#[…]`), także z argumentami zagnieżdżonymi i wielowierszowymi. */
function stripDecorators(head: string): string {
  let text = head;
  for (;;) {
    const match = /^(?:@[\w.]+|#!?\[)/.exec(text);
    if (match === null) return text;
    let end = match[0].length;
    if (match[0].endsWith("[")) end = balancedEnd(text, end - 1, "[", "]");
    else if (text.charAt(end) === "(") end = balancedEnd(text, end, "(", ")");
    text = text.slice(end).trimStart();
  }
}

const DEPTH_DELTA: Readonly<Record<string, number>> = { "(": 1, "[": 1, "{": 1, "<": 1, ")": -1, "]": -1, "}": -1, ">": -1 };
const FIELD_NAME = /(?:^|[\s\]])(?:pub(?:\([a-z: ]*\))?\s+)?([A-Za-z_]\w*)\s*:/;

/** Pola struktury oddzielone przecinkami (Rust) w zakresie `[from, to)`: każde pole jest elementem `property`. */
function commaFields(code: string, from: number, to: number): Raw[] {
  const found: Raw[] = [];
  let depth = 0;
  let start = from;
  for (let index = from; index <= to; index += 1) {
    const char = index === to ? "," : code.charAt(index);
    if (char !== ">" || !"-=".includes(code.charAt(index - 1))) depth += DEPTH_DELTA[char] ?? 0;
    if (char !== "," || (depth !== 0 && index !== to)) continue;
    const begin = skipSpace(code, start, index);
    const name = FIELD_NAME.exec(code.slice(begin, index))?.[1];
    if (name !== undefined) found.push({ kind: "property", name, start: begin, end: lineEndAfter(code, Math.min(index + 1, to)), children: [] });
    start = index + 1;
  }
  return found;
}

function lineEndAfter(code: string, end: number): number {
  const newline = code.indexOf("\n", end);
  const stop = newline === -1 ? code.length : newline + 1;
  return code.slice(end, stop).trim() === "" ? stop : end;
}

function typeName(keyword: string, rest: string): string | null {
  let text = rest;
  if (keyword === "impl") {
    text = text.replace(/^<[^>]*>\s*/, "");
    text = / for (.+)$/.exec(text)?.[1] ?? text;
  }
  return /^(?:[A-Za-z_$][\w$]*(?:::|\.))*([A-Za-z_$][\w$]*)/.exec(text)?.[1] ?? null;
}

function classifyType(code: string, statement: Statement, head: string, end: number): Raw | null {
  const match = TYPE_PATTERN.exec(head);
  if (match === null) return null;
  const keyword = match[1] as string;
  if (RETURNED_RECORD.test(keyword + " " + (match[2] as string))) return null;
  const name = typeName(keyword, match[2] as string);
  if (name === null || RESERVED.has(name)) return null;
  const raw: Raw = { kind: keyword === "type" ? "type" : "class", name, start: statement.start, end, children: [] };
  if (keyword === "impl") Object.assign(raw, { name: "impl " + name, scope: name });
  if (statement.block === -1) return raw;
  const body = code.slice(statement.block + 1, statement.blockEnd);
  if (keyword === "struct" && !body.includes(";") && !DECLARATION_WORD.test(body)) raw.children = commaFields(code, statement.block + 1, statement.blockEnd);
  else if (RECURSE_CLASS.has(keyword)) raw.children = braceElements(code, statement.block + 1, statement.blockEnd, true);
  else if (RECURSE_TOP.has(keyword)) raw.children = braceElements(code, statement.block + 1, statement.blockEnd, false);
  return raw;
}

function classifyFunction(statement: Statement, head: string, end: number, inClass: boolean): Raw | null {
  const match = FUNCTION_PATTERN.exec(head);
  if (match === null) return null;
  const raw: Raw = { kind: inClass ? "method" : "function", name: match[3] as string, start: statement.start, end, children: [] };
  const qualifier = match[1] ?? match[2];
  if (qualifier !== undefined && !inClass) raw.qualifier = qualifier;
  return raw;
}

function classifyVariable(statement: Statement, head: string, end: number): Raw | null {
  const match = VARIABLE_PATTERN.exec(head);
  if (match === null || /^\s+[A-Za-z_*&]/.test(match[2] ?? "")) return null;
  return { kind: ARROW_PATTERN.test(head) ? "function" : "variable", name: match[1] as string, start: statement.start, end, children: [] };
}

function classifyCallable(statement: Statement, head: string, end: number, inClass: boolean): Raw | null {
  if (statement.block === -1 && !inClass) return null;
  const match = CALLABLE_PATTERN.exec(head);
  const name = match?.[1];
  if (match === null || name === undefined || RESERVED.has(name) || head.slice(0, match.index).includes("=")) return null;
  if (CONTROL.has(/^[A-Za-z_]+/.exec(head)?.[0] ?? "")) return null;
  return { kind: inClass ? "method" : "function", name, start: statement.start, end, children: [] };
}

function classifyProperty(statement: Statement, head: string, end: number): Raw | null {
  const accessor = statement.block === -1 ? undefined : /([A-Za-z_$][\w$]*)$/.exec(head)?.[1];
  const name = PROPERTY_PATTERN.exec(head)?.[1] ?? FIELD_PATTERN.exec(head)?.[1] ?? accessor;
  if (name === undefined || RESERVED.has(name)) return null;
  return { kind: "property", name, start: statement.start, end, children: [] };
}

function classify(code: string, statement: Statement, inClass: boolean): Raw | null {
  const cut = statement.block === -1 ? statement.end : statement.block;
  const head = stripDecorators(code.slice(statement.start, cut).replace(/\s+/g, " ").trim());
  if (head === "") return null;
  const end = lineEndAfter(code, statement.end);
  return (
    classifyType(code, statement, head, end) ??
    classifyFunction(statement, head, end, inClass) ??
    classifyVariable(statement, head, end) ??
    classifyCallable(statement, head, end, inClass) ??
    (inClass ? classifyProperty(statement, head, end) : null)
  );
}

/** To elementy języków z blokami w klamrach w zakresie `[from, to)` tekstu bez komentarzy i napisów. */
function braceElements(code: string, from: number, to: number, inClass: boolean): Raw[] {
  const found: Raw[] = [];
  let index = from;
  /** To początek dekoratorów albo atrybutów stojących w osobnych wierszach przed elementem. */
  let lead = -1;
  for (;;) {
    let start = skipSpace(code, index, to);
    while (start < to && ";}".includes(code.charAt(start))) start = skipSpace(code, start + 1, to);
    if (start >= to) return found;
    const statement = readStatement(code, start, to);
    index = Math.max(statement.end, start + 1);
    if (statement.block === -1 && stripDecorators(code.slice(start, statement.end).replace(/\s+/g, " ").trim()) === "") {
      lead = lead === -1 ? start : lead;
      continue;
    }
    const raw = classify(code, statement, inClass);
    if (raw !== null) found.push(lead === -1 ? raw : { ...raw, start: lead });
    lead = -1;
  }
}

interface Frame {
  indent: number;
  raw: Raw;
  items: number;
  open: boolean;
}

function closeFrames(stack: Frame[], indent: number, end: number): void {
  while (stack.length > 0 && (stack[stack.length - 1] as Frame).indent >= indent) (stack.pop() as Frame).raw.end = end;
}

function bracketDelta(line: string): number {
  return (line.match(/[([{]/g)?.length ?? 0) - (line.match(/[)\]}]/g)?.length ?? 0);
}

function pythonDeclaration(line: string, parent: Frame | undefined, indent: number): Pick<Raw, "kind" | "name"> | null {
  const parentKind = parent?.raw.kind;
  if (parentKind === "function" || parentKind === "method") return null;
  const definition = /^\s*(?:async\s+)?(def|class)\s+([A-Za-z_]\w*)/.exec(line);
  if (definition !== null) {
    const callable = parentKind === "class" ? "method" : "function";
    return { kind: definition[1] === "class" ? "class" : callable, name: definition[2] as string };
  }
  if (parentKind !== "class" && indent !== 0) return null;
  const assignment = /^\s*([A-Za-z_]\w*)\s*(?::[^=]+)?=(?!=)/.exec(line);
  if (assignment === null) return null;
  return { kind: parentKind === "class" ? "property" : "variable", name: assignment[1] as string };
}

/** Czy wiersz zaczyna się wewnątrz napisu wielowierszowego. */
function insideString(regions: readonly Region[], lineStart: number): boolean {
  return lineStart > 0 && regionAt(regions, lineStart) === "string" && regionAt(regions, lineStart - 1) === "string";
}

/** Elementy Pythona wyznaczane wcięciami; definicje zagnieżdżone w funkcjach należą do funkcji. */
function pythonElements(text: string, code: string, regions: readonly Region[]): Raw[] {
  const starts = lineStarts(code);
  const roots: Raw[] = [];
  const stack: Frame[] = [];
  let depth = 0;
  let lastEnd = 0;
  for (let row = 0; row < starts.length; row += 1) {
    const lineStart = starts[row] as number;
    const lineEnd = starts[row + 1] ?? code.length;
    const line = code.slice(lineStart, lineEnd);
    const original = text.slice(lineStart, lineEnd).trim();
    const continuation = depth > 0 || insideString(regions, lineStart);
    depth = Math.max(0, depth + bracketDelta(line));
    const onlyString = line.trim() === "" && original !== "" && !original.startsWith("#");
    if (continuation || onlyString) lastEnd = lineEnd;
    if (continuation || line.trim() === "") continue;
    const indent = indentOf(line).length;
    closeFrames(stack, indent, lastEnd);
    lastEnd = lineEnd;
    const parent = stack[stack.length - 1];
    const declared = pythonDeclaration(line, parent, indent);
    if (declared === null) continue;
    const raw: Raw = { ...declared, start: lineStart, end: lineEnd, children: [] };
    (parent?.raw.children ?? roots).push(raw);
    stack.push({ indent, raw, items: 0, open: false });
  }
  closeFrames(stack, 0, lastEnd);
  return roots;
}

/** Czytnik JSON budujący elementy kluczy i pozycji z dokładnymi granicami. */
class JsonReader {
  readonly #text: string;
  #position = 0;

  constructor(text: string) {
    this.#text = text;
  }

  read(): Raw[] {
    const roots: Raw[] = [];
    this.#value(roots);
    this.#space();
    if (this.#position < this.#text.length) this.#fail("nadmiarowa treść po wartości");
    return roots;
  }

  #fail(message: string): never {
    throw new JsonSyntaxError(this.#position, message);
  }

  #space(): void {
    while (this.#position < this.#text.length && " \t\r\n".includes(this.#text.charAt(this.#position))) this.#position += 1;
  }

  #peek(): string {
    this.#space();
    return this.#text.charAt(this.#position);
  }

  #value(children: Raw[]): void {
    const char = this.#peek();
    if (char === "{") this.#object(children);
    else if (char === "[") this.#array(children);
    else if (char === '"') this.#string();
    else this.#literal();
  }

  /** Czyta separator po elemencie kolekcji; `true` oznacza koniec kolekcji. */
  #closes(close: string): boolean {
    const char = this.#peek();
    if (char !== "," && char !== close) this.#fail("oczekiwano , albo " + close);
    this.#position += 1;
    return char === close;
  }

  #object(children: Raw[]): void {
    this.#position += 1;
    if (this.#peek() === "}") {
      this.#position += 1;
      return;
    }
    for (;;) {
      if (this.#peek() !== '"') this.#fail("oczekiwano nazwy klucza w cudzysłowie");
      const raw: Raw = { kind: "key", name: "", start: this.#position, end: 0, children: [] };
      raw.name = this.#string();
      if (this.#peek() !== ":") this.#fail("oczekiwano dwukropka po nazwie klucza");
      this.#position += 1;
      this.#value(raw.children);
      raw.end = this.#position;
      children.push(raw);
      if (this.#closes("}")) return;
    }
  }

  #array(children: Raw[]): void {
    this.#position += 1;
    if (this.#peek() === "]") {
      this.#position += 1;
      return;
    }
    for (let index = 0; ; index += 1) {
      const first = this.#peek();
      const raw: Raw = { kind: "item", name: "[" + String(index) + "]", start: this.#position, end: 0, children: [] };
      this.#value(raw.children);
      raw.end = this.#position;
      if (first === "{" || first === "[") children.push(raw);
      if (this.#closes("]")) return;
    }
  }

  #string(): string {
    const start = this.#position + 1;
    for (let index = start; index < this.#text.length; index += 1) {
      const char = this.#text.charAt(index);
      if (char === "\\") index += 1;
      else if (char === "\n") break;
      else if (char === '"') {
        this.#position = index + 1;
        return this.#text.slice(start, index);
      }
    }
    return this.#fail("niezamknięty napis");
  }

  #literal(): void {
    const pattern = /(?:-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/y;
    pattern.lastIndex = this.#position;
    const match = pattern.exec(this.#text);
    if (match === null) this.#fail(this.#position >= this.#text.length ? "nieoczekiwany koniec treści" : "nieoczekiwany znak " + JSON.stringify(this.#text.charAt(this.#position)));
    this.#position += (match as RegExpExecArray)[0].length;
  }
}

/** Elementy JSON; niepoprawna składnia zgłasza `JsonSyntaxError` z pozycją. */
function jsonElements(text: string): Raw[] {
  return new JsonReader(text).read();
}

const YAML_KEY = /^(\s*)((?:-\s+)*)("[^"]*"|'[^']*'|[^\s#:\-[\]{},&*!|>'"%@`][^:#]*?)\s*:(?:\s+(.*))?$/;
const YAML_ITEM = /^(\s*)-(?:\s+|$)/;
const YAML_SCALAR = /^[|>][+-]?\d*\s*(?:#.*)?$/;

function yamlClose(stack: Frame[], indent: number, isItem: boolean, end: number): void {
  for (;;) {
    const top = stack[stack.length - 1];
    if (top === undefined || top.indent < indent) return;
    if (top.indent === indent && isItem && top.raw.kind === "key" && top.open) return;
    (stack.pop() as Frame).raw.end = end;
  }
}

function yamlPush(stack: Frame[], roots: Raw[], frame: Frame): void {
  (stack[stack.length - 1]?.raw.children ?? roots).push(frame.raw);
  stack.push(frame);
}

/** To elementy YAML wyznaczane wcięciami: klucze odwzorowań i pozycje sekwencji. */
function yamlElements(text: string): Raw[] {
  const starts = lineStarts(text);
  const roots: Raw[] = [];
  const stack: Frame[] = [];
  let rootItems = 0;
  let scalarIndent = -1;
  let lastEnd = 0;
  starts.forEach((lineStart, row) => {
    const lineEnd = starts[row + 1] ?? text.length;
    const line = text.slice(lineStart, lineEnd).replace(/\r?\n$/, "");
    const indent = indentOf(line).length;
    if (line.trim() === "" || line.trim().startsWith("#")) return;
    if (scalarIndent !== -1 && indent > scalarIndent) {
      lastEnd = lineEnd;
      return;
    }
    scalarIndent = -1;
    if (/^(?:---|\.\.\.)(?:\s|$)/.test(line)) {
      yamlClose(stack, 0, false, lastEnd);
      rootItems = 0;
      return;
    }
    const isItem = YAML_ITEM.test(line);
    yamlClose(stack, indent, isItem, lastEnd);
    lastEnd = lineEnd;
    if (isItem) {
      const owner = stack[stack.length - 1];
      const number = owner === undefined ? rootItems++ : owner.items++;
      yamlPush(stack, roots, { indent, raw: { kind: "item", name: "[" + String(number) + "]", start: lineStart, end: lineEnd, children: [] }, items: 0, open: false });
    }
    const key = YAML_KEY.exec(line);
    if (key === null) return;
    const keyIndent = indent + (key[2] ?? "").length;
    const value = (key[4] ?? "").replace(/\s+#.*$/, "").trim();
    if (YAML_SCALAR.test(value)) scalarIndent = keyIndent;
    const name = (key[3] as string).replace(/^["']|["']$/g, "");
    yamlPush(stack, roots, { indent: keyIndent, raw: { kind: "key", name, start: isItem ? lineStart + keyIndent : lineStart, end: lineEnd, children: [] }, items: 0, open: value === "" });
  });
  yamlClose(stack, 0, false, lastEnd);
  return roots;
}

interface TomlState {
  roots: Raw[];
  arrays: Map<string, number>;
  table: Raw | null;
  key: Raw | null;
}

function tomlHeader(state: TomlState, header: RegExpExecArray, lineStart: number, lineEnd: number, lastEnd: number): void {
  if (state.table !== null) state.table.end = lastEnd;
  const base = header[2] as string;
  const isArray = header[1] === "[[";
  const count = state.arrays.get(base) ?? 0;
  if (isArray) state.arrays.set(base, count + 1);
  state.table = { kind: "table", name: isArray ? base + "[" + String(count) + "]" : base, start: lineStart, end: lineEnd, children: [] };
  state.roots.push(state.table);
  state.key = null;
}

function tomlKey(state: TomlState, masked: string, original: string, lineStart: number, lineEnd: number): void {
  const name = /^\s*([A-Za-z0-9_.-]+)\s*=/.exec(masked)?.[1] ?? /^\s*["']([^"']+)["']\s*=/.exec(original)?.[1];
  if (name === undefined) return;
  state.key = { kind: "key", name, start: lineStart, end: lineEnd, children: [] };
  (state.table?.children ?? state.roots).push(state.key);
}

/** To elementy TOML: tabele do następnego nagłówka i klucze z wartościami wielowierszowymi. */
function tomlElements(text: string): Raw[] {
  const regions = scanRegions(text, "toml");
  const code = maskNonCode(text, regions);
  const starts = lineStarts(code);
  const state: TomlState = { roots: [], arrays: new Map(), table: null, key: null };
  let depth = 0;
  let lastEnd = 0;
  for (let row = 0; row < starts.length; row += 1) {
    const lineStart = starts[row] as number;
    const lineEnd = starts[row + 1] ?? code.length;
    const masked = code.slice(lineStart, lineEnd);
    const continuation = depth > 0 || insideString(regions, lineStart);
    if (continuation && state.key !== null) state.key.end = lineEnd;
    if (continuation) lastEnd = lineEnd;
    const header = continuation ? null : /^\s*(\[\[?)\s*([^\]]+?)\s*\]\]?\s*$/.exec(masked);
    if (header === null) depth = Math.max(0, depth + bracketDelta(masked));
    if (continuation || masked.trim() === "") continue;
    if (header === null) tomlKey(state, masked, text.slice(lineStart, lineEnd), lineStart, lineEnd);
    else tomlHeader(state, header, lineStart, lineEnd, lastEnd);
    lastEnd = lineEnd;
  }
  if (state.table !== null) state.table.end = lastEnd;
  return state.roots;
}

/** To sekcje Markdown: od nagłówka do następnego nagłówka tego samego albo wyższego poziomu. */
function markdownElements(text: string): Raw[] {
  const starts = lineStarts(text);
  const roots: Raw[] = [];
  const stack: Frame[] = [];
  let fence: string | null = null;
  starts.forEach((lineStart, row) => {
    const line = text.slice(lineStart, starts[row + 1] ?? text.length);
    const marker = /^\s{0,3}(```+|~~~+)/.exec(line)?.[1]?.slice(0, 3);
    if (marker !== undefined && (fence === null || fence === marker)) fence = fence === null ? marker : null;
    const heading = fence === null && marker === undefined ? /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line.replace(/\r?\n$/, "")) : null;
    if (heading === null) return;
    const level = (heading[1] as string).length;
    closeFrames(stack, level, lineStart);
    const raw: Raw = { kind: "section", name: heading[2] as string, start: lineStart, end: text.length, children: [] };
    (stack[stack.length - 1]?.raw.children ?? roots).push(raw);
    stack.push({ indent: level, raw, items: 0, open: false });
  });
  return roots;
}

function joinPath(parent: string, raw: Raw): string {
  if (parent === "") return raw.qualifier === undefined ? raw.name : raw.qualifier + "." + raw.name;
  if (raw.kind === "item") return parent + raw.name;
  return parent + (raw.kind === "section" ? " > " : ".") + raw.name;
}

interface FlattenState {
  text: string;
  /** To tekst bez komentarzy i napisów dla formatów kodu; `null` dla pozostałych formatów. */
  code: string | null;
  starts: number[];
  elements: Element[];
  used: Map<string, number>;
}

const DECORATOR_LINES_MAX = 60;

/** Indeks wiersza otwierającego dekorator wielowierszowy, który kończy się w wierszu `last`; -1, gdy wiersz nie zamyka dekoratora. */
function decoratorStart(state: FlattenState, code: string, last: number, floor: number): number {
  let balance = 0;
  for (let index = last; index >= 0 && last - index < DECORATOR_LINES_MAX; index -= 1) {
    const from = state.starts[index] ?? 0;
    if (from < floor) return -1;
    const line = code.slice(from, state.starts[index + 1] ?? code.length);
    balance += (line.match(/[)\]}]/g)?.length ?? 0) - (line.match(/[([{]/g)?.length ?? 0);
    if (balance <= 0) return balance === 0 && index !== last && /^\s*(?:@|#!?\[)/.test(line) ? index : -1;
  }
  return -1;
}

/** Przesuwa początek elementu kodu na początek wiersza i w górę o przylegające komentarze, dekoratory i atrybuty. */
function attachLeading(state: FlattenState, code: string, start: number, floor: number): number {
  let row = lineAt(state.starts, start) - 1;
  const lineStart = state.starts[row] ?? 0;
  if (state.text.slice(lineStart, start).trim() !== "") return start;
  let result = lineStart;
  for (; row > 0; row -= 1) {
    const from = state.starts[row - 1] ?? 0;
    const to = state.starts[row] ?? state.text.length;
    const original = state.text.slice(from, to).trim();
    const isComment = original !== "" && code.slice(from, to).trim() === "";
    if (from < floor) break;
    if (!(isComment || original.startsWith("@") || original.startsWith("#["))) {
      const begin = decoratorStart(state, code, row - 1, floor);
      if (begin === -1) break;
      row = begin + 1;
    }
    result = state.starts[row - 1] ?? 0;
  }
  return result;
}

function flatten(state: FlattenState, raws: readonly Raw[], parent: number, parentPath: string, depth: number, floor: number): void {
  let lowest = floor;
  for (const raw of [...raws].sort((a, b) => a.start - b.start)) {
    const base = joinPath(parentPath, raw);
    const seen = (state.used.get(base) ?? 0) + 1;
    state.used.set(base, seen);
    const path = seen === 1 ? base : base + "#" + String(seen);
    const start = state.code === null ? raw.start : attachLeading(state, state.code, raw.start, lowest);
    const index = state.elements.length;
    state.elements.push({ kind: raw.kind, name: raw.name, path, start, end: raw.end, line: lineAt(state.starts, start), endLine: lineAt(state.starts, Math.max(start, raw.end - 1)), parent, depth });
    const childPath = raw.scope === undefined ? path : joinPath(parentPath, { ...raw, name: raw.scope });
    flatten(state, raw.children, index, childPath, depth + 1, raw.start);
    lowest = raw.end;
  }
}

function dataElements(format: StructureFormat, text: string): Raw[] {
  if (format === "json") return jsonElements(text);
  if (format === "yaml") return yamlElements(text);
  if (format === "toml") return tomlElements(text);
  return markdownElements(text);
}

/** To wykaz elementów strukturalnych pliku w kolejności wystąpienia; pusty dla formatu nieobsługiwanego albo treści JSON o błędnej składni. */
function outline(path: string, text: string): Element[] {
  const format = structureFormat(path);
  if (format === null) return [];
  const state: FlattenState = { text, code: null, starts: lineStarts(text), elements: [], used: new Map() };
  let raws: Raw[];
  if (format === "braces" || format === "python") {
    const regions = scanRegions(text, format === "python" ? "python" : languageOf(path));
    const code = maskNonCode(text, regions);
    state.code = code;
    raws = format === "python" ? pythonElements(text, code, regions) : braceElements(code, 0, code.length, false);
  } else {
    try {
      raws = dataElements(format, text);
    } catch (failure) {
      if (failure instanceof JsonSyntaxError) return [];
      throw failure;
    }
  }
  flatten(state, raws, -1, "", 0, 0);
  return state.elements;
}

/**
 * Składa jednowierszowy opis elementu struktury pliku.
 *
 * @param element Element struktury z rodzajem, ścieżką oraz zakresem wierszy.
 * @returns Tekst w postaci „rodzaj ścieżka (w. zakres)”.
 */
function describeElement(element: Element): string {
  const lines = element.line === element.endLine ? "w. " + String(element.line) : "w. " + String(element.line) + "–" + String(element.endLine);
  return element.kind + " " + element.path + " (" + lines + ")";
}

/** Odnajduje element po ścieżce kwalifikowanej albo po nazwie; brak i niejednoznaczność są błędami z wykazem kandydatów. */
function findElement(elements: readonly Element[], selector: string, kind?: ElementKind): Element {
  const pool = kind === undefined ? elements : elements.filter((element) => element.kind === kind);
  const exact = pool.filter((element) => element.path === selector);
  const matches = exact.length > 0 ? exact : pool.filter((element) => element.name === selector);
  if (matches.length === 1) return matches[0] as Element;
  if (matches.length === 0) {
    const known = pool.slice(0, 12).map((element) => element.path).join(", ");
    throw new ToolError("element_not_found", "Brak elementu " + selector + ".", known === "" ? "Plik nie ma rozpoznanych elementów." : "Dostępne: " + known + ".");
  }
  throw new ToolError("element_ambiguous", "Nazwa " + selector + " wskazuje " + String(matches.length) + " elementy.", "Podaj ścieżkę kwalifikowaną: " + matches.map(describeElement).join("; ") + ".");
}

/** To najgłębszy element zawierający pozycję `offset`. */
function enclosingElement(elements: readonly Element[], offset: number): Element | undefined {
  let best: Element | undefined;
  for (const element of elements) if (element.start <= offset && offset < element.end && (best === undefined || element.depth >= best.depth)) best = element;
  return best;
}

/** Elementy, których zakres przecina `[start, end)`; zakres pusty wskazuje element zawierający pozycję. */
function elementsInRange(elements: readonly Element[], start: number, end: number): Element[] {
  return elements.filter((element) => (start === end ? element.start < start && start < element.end : element.start < end && start < element.end));
}

export { JsonSyntaxError, structureFormat, outline, findElement, enclosingElement, elementsInRange, describeElement, jsonElements };
export type { Element, ElementKind, StructureFormat };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
