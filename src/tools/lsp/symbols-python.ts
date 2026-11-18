// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł symboli Pythona. Odpowiada za parser wcięć odtwarzający listę symboli pierwowzoru
// (`ast`): klasy, funkcje, metody, pola klas, stałe i zmienne poziomu modułu wraz z kontenerem,
// końcem bloku i sygnaturą; błąd składni albo znak zerowy dają pustą listę.

import { makeSymbol } from "./symbols-regex.ts";
import type { CodeSymbol } from "./symbols-regex.ts";

// --- Słowa kluczowe i wzorce wierszy ---
/** Słowa kluczowe Pythona, które mogą wyglądać jak nazwa przed dwukropkiem. */
const KEYWORDS = new Set(["else", "try", "finally", "except", "lambda", "pass", "return", "if", "elif", "while", "for", "with", "class", "def", "import", "from", "global", "nonlocal", "assert", "del", "raise", "yield", "await", "async", "break", "continue", "match", "case"]);
/** Nagłówek bloku: klasa, funkcja albo funkcja asynchroniczna. */
const BLOCK_HEADER = /^(\s*)(class|async\s+def|def)\s+([A-Za-z_]\w*)/;
/** Przypisanie albo adnotacja pojedynczej nazwy (bez `==`, bez `+=`, bez krotek). */
const ASSIGNMENT = /^(\s*)([A-Za-z_]\w*)\s*(?::(?!=)|=(?!=))/;

/** Otwarty blok podczas przechodzenia po wierszach. */
interface OpenBlock {
  indent: number;
  name: string;
  isClass: boolean;
  symbol: CodeSymbol | null;
}

// --- Pomocnicze: wcięcie, stan ciągów i nawiasów ---
/** Szerokość wcięcia; tabulator przesuwa do następnej wielokrotności 8 jak w Pythonie. */
function indentWidth(line: string): number {
  let width = 0;
  for (const char of line) {
    if (char === " ") width += 1;
    else if (char === "\t") width = (Math.floor(width / 8) + 1) * 8;
    else break;
  }
  return width;
}

/** Stan skanera między wierszami: głębokość nawiasów i otwarty ciąg potrójny. */
interface ScanState {
  depth: number;
  triple: string | null;
}

/**
 * Aktualizuje stan skanera po jednym wierszu: śledzi ciągi potrójne, pomija ciągi zwykłe
 * i komentarze oraz liczy nawiasy, aby rozpoznać wiersze kontynuacji.
 */
function scanLine(line: string, state: ScanState): void {
  let index = 0;
  while (index < line.length) {
    const rest = line.slice(index);
    if (state.triple !== null) {
      const close = rest.indexOf(state.triple);
      if (close < 0) return;
      index += close + 3;
      state.triple = null;
      continue;
    }
    const char = line[index]!;
    if (char === "#") return;
    if (rest.startsWith('"""') || rest.startsWith("'''")) {
      state.triple = rest.slice(0, 3);
      index += 3;
      continue;
    }
    if (char === '"' || char === "'") {
      let end = index + 1;
      while (end < line.length && line[end] !== char) end += line[end] === "\\" ? 2 : 1;
      index = end + 1;
      continue;
    }
    if (char === "(" || char === "[" || char === "{") state.depth += 1;
    else if (char === ")" || char === "]" || char === "}") state.depth = Math.max(0, state.depth - 1);
    index += 1;
  }
}

/** Czy wiersz jest pusty albo zawiera tylko komentarz. */
function isBlank(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.length === 0 || trimmed.startsWith("#");
}

/** Czy nazwa jest stałą w rozumieniu `str.isupper()`: ma literę i wszystkie litery są wielkie. */
function isUpperName(name: string): boolean {
  return /[A-Za-z]/.test(name) && name === name.toUpperCase();
}

// --- Sygnatura funkcji ---
/** Tekst parametrów od nawiasu otwierającego w wierszu `start` do nawiasu domykającego. */
function parameterText(lines: readonly string[], start: number): string {
  const joined: string[] = [];
  let depth = 0;
  let began = false;
  for (let index = start; index < lines.length; index++) {
    const line = lines[index]!;
    let piece = "";
    for (const char of line) {
      if (char === "#" && depth > 0) break;
      if (char === "(") {
        depth += 1;
        if (!began) {
          began = true;
          continue;
        }
      } else if (char === ")") {
        depth -= 1;
        if (began && depth === 0) {
          joined.push(piece);
          return joined.join(" ");
        }
      }
      if (began) piece += char;
    }
    if (began) joined.push(piece);
    if (!began) return "";
  }
  return joined.join(" ");
}

/** Dzieli tekst parametrów po przecinkach najwyższego poziomu. */
function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of text) {
    if (char === "(" || char === "[" || char === "{") depth += 1;
    else if (char === ")" || char === "]" || char === "}") depth -= 1;
    if (char === "," && depth === 0) {
      parts.push(current);
      current = "";
    } else current += char;
  }
  parts.push(current);
  return parts;
}

/** Nazwy parametrów jak w pierwowzorze: `self, value, *rest, key, **kw`; `*` i `/` są pomijane. */
function parameterNames(text: string): string {
  const names: string[] = [];
  for (const raw of splitTopLevel(text)) {
    const part = raw.trim();
    if (part.length === 0 || part === "*" || part === "/") continue;
    const prefix = part.startsWith("**") ? "**" : part.startsWith("*") ? "*" : "";
    const body = part.slice(prefix.length);
    const name = body.split(/[:=]/)[0]!.trim();
    if (name.length > 0) names.push(prefix + name);
  }
  return names.join(", ");
}

// --- Parser ---
/**
 * Symbole modułu Pythona: klasy i funkcje (metody wewnątrz klas) z kontenerem `A.B`, pola klas,
 * stałe (`NAZWA`) i zmienne poziomu modułu oraz klas. Ciała funkcji nie są przeglądane. Tekst ze
 * znakiem zerowym daje pustą listę.
 */
function pythonSymbols(filePath: string, text: string): CodeSymbol[] {
  if (text.includes("\0")) return [];
  const lines = text.split(/\r\n|\r|\n/);
  const found: CodeSymbol[] = [];
  const stack: OpenBlock[] = [];
  const state: ScanState = { depth: 0, triple: null };
  let lastCodeLine = 0;
  const closeBlocks = (indent: number): void => {
    while (stack.length > 0 && stack[stack.length - 1]!.indent >= indent) {
      const block = stack.pop()!;
      if (block.symbol !== null) block.symbol.end_line = Math.max(block.symbol.line, lastCodeLine);
    }
  };
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    const continuation = state.depth > 0 || state.triple !== null;
    scanLine(line, state);
    if (isBlank(line) && !continuation) continue;
    if (continuation) {
      lastCodeLine = index + 1;
      continue;
    }
    const indent = indentWidth(line);
    closeBlocks(indent);
    lastCodeLine = index + 1;
    const top = stack[stack.length - 1];
    const insideFunction = top !== undefined && !top.isClass;
    const container = stack.map((block) => block.name).join(".");
    const header = BLOCK_HEADER.exec(line);
    if (header !== null) {
      const isClass = header[2] === "class";
      const name = header[3]!;
      let symbol: CodeSymbol | null = null;
      if (!insideFunction) {
        const prefix = header[2]!.replace(/\s+/g, " ");
        const detail = isClass ? "" : prefix + " " + name + "(" + parameterNames(parameterText(lines, index)) + ")";
        symbol = makeSymbol(name, isClass ? "class" : top?.isClass ? "method" : "function", filePath, index + 1, 0, container, detail);
        found.push(symbol);
      }
      stack.push({ indent, name, isClass, symbol });
      continue;
    }
    if (insideFunction) continue;
    const assignment = ASSIGNMENT.exec(line);
    if (assignment !== null && !KEYWORDS.has(assignment[2]!)) {
      const name = assignment[2]!;
      const kind = top?.isClass ? "field" : isUpperName(name) ? "constant" : "variable";
      found.push(makeSymbol(name, kind, filePath, index + 1, 0, container));
    }
  }
  closeBlocks(-1);
  return found;
}

export { pythonSymbols, indentWidth, parameterNames };
