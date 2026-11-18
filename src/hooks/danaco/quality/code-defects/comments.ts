// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł skanera komentarzy źródeł. Odpowiada za wydzielenie komentarzy z kodu w stylu `//` i
// komentarzy blokowych oraz w stylu `#` razem z dokumentacją (komentarze dokumentujące, literały
// dokumentacji Pythona), z uwzględnieniem literałów tekstowych, szablonów i wyrażeń regularnych,
// które mogą zawierać znaki komentarza. Skaner zwraca też dwie kopie kodu: bez komentarzy i bez
// zawartości literałów oraz bez samych komentarzy.

// --- Typy wyniku ---
/** Styl komentarzy: `slash` to `//` i komentarze blokowe, `hash` to `#` i dokumentacja Pythona. */
type SourceStyle = "slash" | "hash";

/** Rodzaj komentarza: wiersze `//` albo `#`, blok bez dokumentacji i komentarz dokumentujący. */
type CommentKind = "line" | "block" | "doc";

/** Wiersz komentarza: numer wiersza źródła, tekst bez znaczników i długość surowego zapisu. */
interface CommentLine {
  line: number;
  text: string;
  length: number;
}

/**
 * Komentarz złożony z jednego lub kilku wierszy. `standalone` oznacza, że przed komentarzem
 * w jego pierwszym wierszu nie ma kodu.
 */
interface CommentBlock {
  kind: CommentKind;
  startLine: number;
  endLine: number;
  lines: CommentLine[];
  standalone: boolean;
}

/** Wynik skanu: komentarze, kod bez komentarzy i literałów oraz kod bez samych komentarzy. */
interface ScanResult {
  comments: CommentBlock[];
  masked: string;
  code: string;
}

// --- Stałe rozpoznania ---
/** Znaki, po których ukośnik zaczyna wyrażenie regularne, a nie dzielenie. */
const REGEX_PRECEDERS = /(?:^|[(,=:[!&|?{};])$/;

/** Słowa kluczowe, po których ukośnik zaczyna wyrażenie regularne. */
const REGEX_KEYWORDS = /(?:^|[^\w$])(?:return|typeof|case|of|in|delete|void|throw|new|yield|await)$/;

/** Długość ogona kodu pamiętanego do rozpoznania wyrażenia regularnego. */
const TAIL_LENGTH = 24;

/** Wiersz sygnatury funkcji albo klasy Pythona kończący się dwukropkiem. */
const PYTHON_BLOCK_START = /:\s*(?:#.*)?$/;

// --- Pomocnicze ---
/** Zamienia każdy znak oprócz końca wiersza na spację, zachowując układ wierszy. */
function blank(segment: string): string {
  return segment.replace(/[^\n]/g, " ");
}

/** Liczy wiersze zakończone w fragmencie. */
function countLines(segment: string): number {
  let count = 0;
  for (let index = segment.indexOf("\n"); index !== -1; index = segment.indexOf("\n", index + 1)) count++;
  return count;
}

/** Zwraca pozycję za literałem tekstowym zaczynającym się na `start` albo koniec wiersza. */
function literalEnd(text: string, start: number): number {
  const quote = text[start];
  let index = start + 1;
  while (index < text.length) {
    const character = text[index];
    if (character === "\\") index += 2;
    else if (character === quote) return index + 1;
    else if (character === "\n" && quote !== "`") return index;
    else index++;
  }
  return text.length;
}

/** Zwraca pozycję za wyrażeniem regularnym zaczynającym się na `start` albo -1, gdy to nie ono. */
function regexEnd(text: string, start: number): number {
  let index = start + 1;
  let inClass = false;
  while (index < text.length) {
    const character = text[index];
    if (character === "\n") return -1;
    if (character === "\\") index += 2;
    else if (character === "[") {
      inClass = true;
      index++;
    } else if (character === "]") {
      inClass = false;
      index++;
    } else if (character === "/" && !inClass) {
      index++;
      while (index < text.length && /[a-z]/.test(text[index] ?? "")) index++;
      return index;
    } else index++;
  }
  return -1;
}

// --- Skaner stylu slash ---
/** Wiersz komentarza liniowego zebrany w trakcie skanu, przed scaleniem w bloki. */
interface RawLineComment {
  line: number;
  text: string;
  length: number;
  standalone: boolean;
}

/** Zamienia komentarz blokowy na wiersze tekstu bez znaczników i wiodących gwiazdek. */
function blockLines(raw: string, firstLine: number): CommentLine[] {
  return raw.split("\n").map((row, offset) => ({
    line: firstLine + offset,
    text: row
      .replace(/^\s*\/\*+\s?/, "")
      .replace(/\s*\*\/\s*$/, "")
      .replace(/^\s*\*+\s?/, ""),
    length: row.length,
  }));
}

/** Scala sąsiednie samodzielne wiersze `//` albo `#` w bloki; komentarz po kodzie jest osobny. */
function mergeLineComments(items: RawLineComment[]): CommentBlock[] {
  const blocks: CommentBlock[] = [];
  let current: CommentBlock | undefined;
  for (const item of items) {
    const line: CommentLine = { line: item.line, text: item.text, length: item.length };
    if (current !== undefined && item.standalone && current.standalone && item.line === current.endLine + 1) {
      current.lines.push(line);
      current.endLine = item.line;
    } else {
      current = { kind: "line", startLine: item.line, endLine: item.line, lines: [line], standalone: item.standalone };
      blocks.push(current);
    }
  }
  return blocks;
}

/** Skanuje źródło ze stylem komentarzy `//` i blokowych. */
function scanSlash(text: string): ScanResult {
  const masked: string[] = [];
  const code: string[] = [];
  const lineComments: RawLineComment[] = [];
  const blocks: CommentBlock[] = [];
  let tail = "";
  let line = 1;
  let lineStart = 0;
  let index = 0;
  while (index < text.length) {
    const character = text[index] ?? "";
    const standalone = text.slice(lineStart, index).trim() === "";
    if (character === "/" && text[index + 1] === "/") {
      const found = text.indexOf("\n", index);
      const end = found === -1 ? text.length : found;
      const raw = text.slice(index, end);
      lineComments.push({ line, text: raw.replace(/^\/\/+\s?/, ""), length: raw.length, standalone });
      masked.push(blank(raw));
      code.push(blank(raw));
      index = end;
    } else if (character === "/" && text[index + 1] === "*") {
      const found = text.indexOf("*/", index + 2);
      const end = found === -1 ? text.length : found + 2;
      const raw = text.slice(index, end);
      const kind: CommentKind = raw.startsWith("/**") && !raw.startsWith("/***") ? "doc" : "block";
      const lines = blockLines(raw, line);
      blocks.push({ kind, startLine: line, endLine: line + lines.length - 1, lines, standalone });
      masked.push(blank(raw));
      code.push(blank(raw));
      const breaks = countLines(raw);
      line += breaks;
      if (breaks > 0) lineStart = index + raw.lastIndexOf("\n") + 1;
      index = end;
    } else if (character === '"' || character === "'" || character === "`") {
      const end = literalEnd(text, index);
      const raw = text.slice(index, end);
      const inner = raw.length >= 2 && raw.endsWith(character) ? raw.slice(1, -1) : raw.slice(1);
      const closing = raw.length >= 2 && raw.endsWith(character) ? character : "";
      masked.push(character + blank(inner) + closing);
      code.push(raw);
      tail = (tail + character).slice(-TAIL_LENGTH);
      const breaks = countLines(raw);
      line += breaks;
      if (breaks > 0) lineStart = index + raw.lastIndexOf("\n") + 1;
      index = end;
    } else if (
      character === "/" &&
      (REGEX_PRECEDERS.test(tail) || REGEX_KEYWORDS.test(tail)) &&
      regexEnd(text, index) !== -1
    ) {
      const end = regexEnd(text, index);
      const raw = text.slice(index, end);
      masked.push("/" + blank(raw.slice(1, -1)) + "/");
      code.push(raw);
      tail = (tail + "/").slice(-TAIL_LENGTH);
      index = end;
    } else {
      if (character === "\n") {
        line++;
        lineStart = index + 1;
      }
      masked.push(character);
      code.push(character);
      if (!/\s/.test(character)) tail = (tail + character).slice(-TAIL_LENGTH);
      index++;
    }
  }
  const comments = [...mergeLineComments(lineComments), ...blocks].sort((a, b) => a.startLine - b.startLine);
  return { comments, masked: masked.join(""), code: code.join("") };
}

// --- Skaner stylu hash ---
/** Zwraca początek ciągu potrójnego cudzysłowu na pozycji albo pusty napis. */
function tripleAt(text: string, index: number): string {
  const three = text.slice(index, index + 3);
  return three === '"""' || three === "'''" ? three : "";
}

/** Czy przed wierszem `line` jest początek bloku z docstringiem albo początek pliku. */
function followsBlockStart(rows: readonly string[], line: number): boolean {
  for (let index = line - 2; index >= 0; index--) {
    const row = (rows[index] ?? "").trim();
    if (row === "" || row.startsWith("#")) continue;
    return PYTHON_BLOCK_START.test(row);
  }
  return true;
}

/** Zamienia literał dokumentacji na wiersze tekstu bez cudzysłowów. */
function docLines(raw: string, quote: string, firstLine: number): CommentLine[] {
  const inner = raw.slice(quote.length, raw.endsWith(quote) && raw.length >= quote.length * 2 ? -quote.length : undefined);
  return inner.split("\n").map((row, offset) => ({ line: firstLine + offset, text: row.trim(), length: row.length }));
}

/** Skanuje źródło ze stylem `#` i literałami dokumentacji. */
function scanHash(text: string): ScanResult {
  const rows = text.split("\n");
  const masked: string[] = [];
  const code: string[] = [];
  const lineComments: RawLineComment[] = [];
  const docs: CommentBlock[] = [];
  let line = 1;
  let lineStart = 0;
  let index = 0;
  while (index < text.length) {
    const character = text[index] ?? "";
    const standalone = text.slice(lineStart, index).trim() === "";
    const triple = tripleAt(text, index);
    if (character === "#") {
      const found = text.indexOf("\n", index);
      const end = found === -1 ? text.length : found;
      const raw = text.slice(index, end);
      if (!(line === 1 && raw.startsWith("#!"))) lineComments.push({ line, text: raw.replace(/^#+\s?/, ""), length: raw.length, standalone });
      masked.push(blank(raw));
      code.push(blank(raw));
      index = end;
    } else if (character === '"' || character === "'") {
      const quote = triple === "" ? character : triple;
      let end: number;
      if (triple === "") end = literalEnd(text, index);
      else {
        const found = text.indexOf(triple, index + 3);
        end = found === -1 ? text.length : found + 3;
      }
      const raw = text.slice(index, end);
      const breaks = countLines(raw);
      const keep = quote.length;
      const hasClosing = raw.length >= keep * 2 && raw.endsWith(quote);
      masked.push(quote + blank(raw.slice(keep, hasClosing ? -keep : undefined)) + (hasClosing ? quote : ""));
      code.push(raw);
      if (standalone && followsBlockStart(rows, line)) {
        const lines = docLines(raw, quote, line);
        docs.push({ kind: "doc", startLine: line, endLine: line + breaks, lines, standalone: true });
      }
      line += breaks;
      if (breaks > 0) lineStart = index + raw.lastIndexOf("\n") + 1;
      index = end;
    } else {
      if (character === "\n") {
        line++;
        lineStart = index + 1;
      }
      masked.push(character);
      code.push(character);
      index++;
    }
  }
  const comments = [...mergeLineComments(lineComments), ...docs].sort((a, b) => a.startLine - b.startLine);
  return { comments, masked: masked.join(""), code: code.join("") };
}

// --- Punkt wejścia ---
/** Skanuje źródło w podanym stylu komentarzy. */
function scanSource(text: string, style: SourceStyle): ScanResult {
  return style === "slash" ? scanSlash(text) : scanHash(text);
}

export { scanSource };
export type { CommentBlock, CommentKind, CommentLine, ScanResult, SourceStyle };
