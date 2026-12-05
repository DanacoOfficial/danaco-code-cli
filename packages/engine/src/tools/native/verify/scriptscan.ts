// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/verify/scriptscan.ts
// Responsibility:   Moduł scriptscan.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: weryfikacja — analiza struktury funkcji JavaScript i TypeScript.
 *
 * Moduł rozpoznaje w kodzie JavaScript i TypeScript pełny zbiór postaci funkcji — deklaracje,
 * wyrażenia funkcyjne, funkcje strzałkowe i metody — wraz z ich zakresem treści i nazwą
 * kwalifikowaną, rozróżniając treść funkcji od adnotacji typów i literałów typów. Wynik służy
 * do pomiaru złożoności, w którym każda funkcja liczona jest osobno, bez kodu funkcji zagnieżdżonych.
 *
 * Zależności: moduł pomiaru złożoności programu (typ opisu funkcji).
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco Official; wszelkie prawa zastrzeżone.
 */

import type { FunctionComplexity } from "./complexity.ts";

const ANONYMOUS = "(anonimowa)";
const RETURN_TYPE_MAX = 2000;
const GENERICS_MAX = 200;
const QUOTES = "\"'`";
const CONTROL_WORDS = new Set(["if", "for", "while", "switch", "catch", "with", "return", "typeof", "await", "yield", "new", "delete", "void", "instanceof", "do", "else", "case", "throw", "super", "import"]);
const STATEMENT_WORDS = new Set(["return", "throw", "break", "continue", "if", "for", "while", "do", "const", "let", "var", "yield", "await", "case", "new", "delete", "switch", "try", "else", "function", "class"]);
const TYPE_OPERATORS = new Set(["is", "extends", "keyof", "typeof", "infer", "readonly", "asserts", "unique"]);
const TYPE_BODIES = new Set(["void", "boolean", "string", "number", "never", "unknown", "any", "object", "bigint", "symbol"]);
const ASSIGNED = /([\w$#]+)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:<.*>\s*)?$/;
const PROPERTY = /([\w$#]+)\s*:\s*(?:async\s+)?$/;
const TYPED_ARROW = /([\w$#]+)\s*(?::[^=(]+)?=\s*(?:async\s+)?(?:<[^(]*>\s*)?\(/;
const CLASS = /(?<![.\w$])class\s+([\w$]+)[^{;()]*\{/g;
const TYPE_ALIAS = /^\s*(?:export\s+)?(?:declare\s+)?type\s/;

/** To funkcja znaleziona w kodzie: nazwa, miejsce nagłówka i zakres treści. */
interface Span {
  name: string;
  at: number;
  from: number;
  to: number;
}

interface Header {
  name: string;
  at: number;
}

interface Source {
  /** To kod z komentarzami i napisami zastąpionymi odstępami. */
  code: string;
  text: string;
  /** To pozycja nawiasu sparowanego dla każdego nawiasu albo -1. */
  pairs: Int32Array;
}

function isSpace(char: string): boolean {
  return char === " " || char === "\n" || char === "\t" || char === "\r";
}

function isWordChar(char: string): boolean {
  return char !== "" && /[\w$#]/.test(char);
}

function forward(code: string, index: number): number {
  let cursor = index;
  while (cursor < code.length && isSpace(code.charAt(cursor))) cursor += 1;
  return cursor;
}

function backward(code: string, index: number): number {
  let cursor = index;
  while (cursor >= 0 && isSpace(code.charAt(cursor))) cursor -= 1;
  return cursor;
}

function wordEndingAt(code: string, end: number): string {
  let start = end;
  while (start >= 0 && isWordChar(code.charAt(start))) start -= 1;
  return code.slice(start + 1, end + 1);
}

function wordStartingAt(code: string, start: number): string {
  let end = start;
  while (end < code.length && isWordChar(code.charAt(end))) end += 1;
  return code.slice(start, end);
}

function matchBrackets(code: string): Int32Array {
  const pairs = new Int32Array(code.length).fill(-1);
  const stack: number[] = [];
  for (let index = 0; index < code.length; index += 1) {
    const char = code.charCodeAt(index);
    if (char === 40 || char === 91 || char === 123) stack.push(index);
    else if (char === 41 || char === 93 || char === 125) {
      const open = stack.pop();
      if (open === undefined) continue;
      pairs[open] = index;
      pairs[index] = open;
    }
  }
  return pairs;
}

function pairOf(source: Source, index: number): number {
  return source.pairs[index] ?? -1;
}

interface TypeScan {
  index: number;
  /** Prawda, gdy następny człon musi być typem, więc klamra otwiera literał typu, a nie treść funkcji. */
  expect: boolean;
  angle: number;
  /** Prawda bezpośrednio po grupie w nawiasach okrągłych: `=>` tworzy wtedy typ funkcyjny. */
  group: boolean;
  conditional: number;
}

function typeGroup(source: Source, scan: TypeScan, round: boolean): number | null {
  const close = pairOf(source, scan.index);
  if (close < 0) return -1;
  scan.index = close + 1;
  scan.expect = false;
  scan.group = round;
  return null;
}

function typeWord(source: Source, scan: TypeScan): number | null {
  const word = wordStartingAt(source.code, scan.index);
  if (STATEMENT_WORDS.has(word)) return -1;
  scan.expect = TYPE_OPERATORS.has(word);
  scan.group = false;
  scan.index += word.length;
  return null;
}

function typeOperator(source: Source, scan: TypeScan, char: string): number | null {
  const arrow = char === "=" && source.code.charAt(scan.index + 1) === ">" && scan.group;
  if (char === ">") scan.angle = Math.max(0, scan.angle - 1);
  else if (char === "<") scan.angle += 1;
  else if (char === "?") scan.conditional += 1;
  else if (char === ":" && scan.conditional > 0) scan.conditional -= 1;
  else if (char === "," ? scan.angle === 0 : !arrow && !"|&.-".includes(char)) return -1;
  scan.index += arrow ? 2 : 1;
  scan.expect = char !== ">";
  scan.group = false;
  return null;
}

function typeStep(source: Source, scan: TypeScan): number | null {
  const char = source.code.charAt(scan.index);
  if (isSpace(char)) {
    if (QUOTES.includes(source.text.charAt(scan.index))) scan.expect = false;
    scan.index += 1;
    return null;
  }
  if (char === "{" && !scan.expect && scan.angle === 0) return scan.index;
  if (char === "{" || char === "(" || char === "[") return typeGroup(source, scan, char === "(");
  return isWordChar(char) ? typeWord(source, scan) : typeOperator(source, scan, char);
}

/** To pozycja klamry otwierającej treść funkcji po nawiasie zamykającym parametry, z pominięciem typu zwracanego, albo -1. */
function bodyAfterParameters(source: Source, close: number): number {
  const start = forward(source.code, close + 1);
  const first = source.code.charAt(start);
  if (first === "{") return start;
  if (first !== ":") return -1;
  const scan: TypeScan = { index: start + 1, expect: true, angle: 0, group: false, conditional: 0 };
  const limit = Math.min(source.code.length, scan.index + RETURN_TYPE_MAX);
  while (scan.index < limit) {
    const verdict = typeStep(source, scan);
    if (verdict !== null) return verdict;
  }
  return -1;
}

/** Nazwa zmiennej, pola albo właściwości, do której przypisano funkcję zaczynającą się we wskazanym miejscu. */
function assignedName(code: string, at: number): string {
  const head = code.slice(code.lastIndexOf("\n", at - 1) + 1, at);
  return (ASSIGNED.exec(head) ?? PROPERTY.exec(head))?.[1] ?? ANONYMOUS;
}

/** To pozycja znaku `<` otwierającego parametry typu zamknięte we wskazanym miejscu albo -1. */
function genericsStart(source: Source, end: number): number {
  let depth = 0;
  for (let index = end; index >= Math.max(0, end - GENERICS_MAX); index -= 1) {
    const char = source.code.charAt(index);
    if (char === ">") depth += 1;
    else if (char === "<") depth -= 1;
    else if (")]}".includes(char)) index = pairOf(source, index);
    else if (";([{".includes(char)) return -1;
    if (depth === 0) return index;
  }
  return -1;
}

function nameEnd(source: Source, open: number): number {
  let end = backward(source.code, open - 1);
  if (source.code.charAt(end) === ">" && source.code.charAt(end - 1) !== "=") {
    const start = genericsStart(source, end);
    end = start < 0 ? -1 : backward(source.code, start - 1);
  }
  return source.code.charAt(end) === "*" ? backward(source.code, end - 1) : end;
}

/** To nagłówek funkcji albo metody przed nawiasem otwierającym parametry; `null` dla wywołań i instrukcji sterujących. */
function headerBefore(source: Source, open: number): Header | null {
  const code = source.code;
  const end = nameEnd(source, open);
  if (code.charAt(end) === "]") return pairOf(source, end) < 0 ? null : { name: "[…]", at: pairOf(source, end) };
  const word = wordEndingAt(code, end);
  if (word === "" || CONTROL_WORDS.has(word)) return null;
  const at = end - word.length + 1;
  if (word === "function") return { name: assignedName(code, at), at };
  let before = backward(code, at - 1);
  if (code.charAt(before) === ".") return null;
  if (code.charAt(before) === "*") before = backward(code, before - 1);
  return wordEndingAt(code, before) === "function" ? { name: word, at: before - 7 } : { name: word, at };
}

/** To funkcje ze słowem `function` oraz metody klas i literałów obiektów. */
function blockSpans(source: Source): Span[] {
  const spans: Span[] = [];
  for (let open = source.code.indexOf("("); open >= 0; open = source.code.indexOf("(", open + 1)) {
    const close = pairOf(source, open);
    const header = close < 0 ? null : headerBefore(source, open);
    if (header === null) continue;
    const body = bodyAfterParameters(source, close);
    const end = body < 0 ? -1 : pairOf(source, body);
    if (end >= 0) spans.push({ ...header, from: body, to: end + 1 });
  }
  return spans;
}

/** Ostatni znaczący znak przed pozycją; koniec napisu daje znak cudzysłowu, komentarz jest pomijany. */
function lastSignificant(source: Source, index: number): string {
  for (let cursor = index; cursor >= 0; cursor -= 1) {
    const raw = source.text.charAt(cursor);
    if (isSpace(raw)) continue;
    if (!isSpace(source.code.charAt(cursor)) || QUOTES.includes(raw)) return raw;
  }
  return "";
}

function endsStatement(source: Source, newline: number): boolean {
  const next = source.code.charAt(forward(source.code, newline + 1));
  if (next === "") return true;
  if (".?:&|+-*/%<>=,)]}([".includes(next)) return false;
  return !"=>([{,+-*/%&|^?:!~<.".includes(lastSignificant(source, newline - 1));
}

function bareAssignment(code: string, index: number): boolean {
  return !"=>".includes(code.charAt(index + 1)) && !"=!<>+-*/%&|^?".includes(code.charAt(index - 1));
}

function isTypeBody(code: string, from: number): boolean {
  const word = wordStartingAt(code, from);
  if (!TYPE_BODIES.has(word)) return false;
  const next = code.charAt(forward(code, from + word.length));
  return next === "" || ";,)>=|&[]}".includes(next);
}

/**
 * Koniec treści funkcji strzałkowej będącej wyrażeniem; -1, gdy strzałka należy do typu funkcyjnego.
 * `annotated` oznacza strzałkę w miejscu adnotacji typu: przypisanie po niej kończy typ, nie wyrażenie.
 */
function expressionEnd(source: Source, from: number, annotated: boolean): number {
  const code = source.code;
  if (isTypeBody(code, from)) return -1;
  let index = from;
  while (index < code.length) {
    const char = code.charAt(index);
    if (char === "(" || char === "[" || char === "{") {
      const close = pairOf(source, index);
      if (close < 0) return code.length;
      index = close;
    } else if (",;)]}".includes(char)) return index;
    else if (annotated && char === "=" && bareAssignment(code, index)) return -1;
    else if (char === "\n" && endsStatement(source, index)) return index;
    index += 1;
  }
  return code.length;
}

function arrowHeader(source: Source, arrow: number): Header {
  const code = source.code;
  const end = backward(code, arrow - 1);
  const open = code.charAt(end) === ")" ? pairOf(source, end) : -1;
  if (open >= 0) return { name: assignedName(code, open), at: open };
  const lineStart = code.lastIndexOf("\n", arrow) + 1;
  const typed = TYPED_ARROW.exec(code.slice(lineStart, arrow));
  if (typed !== null) return { name: typed[1] as string, at: lineStart + typed.index };
  const at = end - wordEndingAt(code, end).length + 1;
  return { name: assignedName(code, at), at };
}

function arrowSpans(source: Source): Span[] {
  const spans: Span[] = [];
  for (let arrow = source.code.indexOf("=>"); arrow >= 0; arrow = source.code.indexOf("=>", arrow + 2)) {
    if (TYPE_ALIAS.test(source.code.slice(source.code.lastIndexOf("\n", arrow) + 1, arrow))) continue;
    const next = forward(source.code, arrow + 2);
    const header = arrowHeader(source, arrow);
    const block = source.code.charAt(next) === "{";
    const to = block ? pairOf(source, next) + 1 : expressionEnd(source, next, lastSignificant(source, header.at - 1) === ":");
    if (to >= next && to > arrow + 2) spans.push({ ...header, from: block ? next : arrow + 2, to });
  }
  return spans;
}

function classSpans(source: Source): Span[] {
  const spans: Span[] = [];
  for (const match of source.code.matchAll(CLASS)) {
    const from = match.index + match[0].length - 1;
    const close = pairOf(source, from);
    if (close >= 0) spans.push({ name: match[1] as string, at: match.index, from, to: close + 1 });
  }
  return spans;
}

/** To kod własny funkcji: treść bez funkcji w niej zagnieżdżonych. */
function ownCode(code: string, spans: readonly Span[], index: number): string {
  const span = spans[index] as Span;
  let own = "";
  let cursor = span.from;
  for (let next = index + 1; next < spans.length; next += 1) {
    const child = spans[next] as Span;
    if (child.from >= span.to) break;
    if (child.from < cursor) continue;
    own += code.slice(cursor, child.from) + " ";
    cursor = Math.min(child.to, span.to);
  }
  return own + code.slice(cursor, span.to);
}

function lineStarts(code: string): number[] {
  const starts = [0];
  for (let index = code.indexOf("\n"); index >= 0; index = code.indexOf("\n", index + 1)) starts.push(index + 1);
  return starts;
}

function lineOf(starts: readonly number[], offset: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((starts[middle] as number) <= offset) low = middle;
    else high = middle - 1;
  }
  return low + 1;
}

interface Open {
  span: Span;
  name: string;
}

function qualifiedName(span: Span, parent: Open | undefined, classes: readonly Span[]): string {
  if (parent !== undefined) return parent.name + " > " + span.name;
  const owner = classes.findLast((item) => item.from < span.from && span.from < item.to);
  return owner === undefined ? span.name : owner.name + "." + span.name;
}

/**
 * To funkcje pliku JavaScript albo TypeScript: deklaracje, wyrażenia funkcyjne, funkcje strzałkowe i metody.
 * Każda funkcja jest liczona osobno, bez kodu funkcji w niej zagnieżdżonych.
 */
function scriptFunctions(text: string, code: string, decisions: (own: string) => number): FunctionComplexity[] {
  const source: Source = { code, text, pairs: matchBrackets(code) };
  const spans = [...blockSpans(source), ...arrowSpans(source)].sort((left, right) => left.from - right.from || right.to - left.to);
  const classes = classSpans(source);
  const starts = lineStarts(code);
  const open: Open[] = [];
  const found: FunctionComplexity[] = [];
  for (const [index, span] of spans.entries()) {
    while (open.length > 0 && (open[open.length - 1] as Open).span.to <= span.from) open.pop();
    const name = qualifiedName(span, open[open.length - 1], classes);
    found.push({ name, line: lineOf(starts, span.at), complexity: 1 + decisions(ownCode(code, spans, index)) });
    open.push({ span, name });
  }
  return found.sort((left, right) => left.line - right.line);
}

export { scriptFunctions };

/*
 * (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
 * Licencja własnościowa Danaco Official; redystrybucja, modyfikacja i użycie poza warunkami licencji są zabronione.
 * Kontakt wsparcia: support@danaco-group.pl.
 * Koniec pliku.
 */

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
