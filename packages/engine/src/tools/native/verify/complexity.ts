// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/verify/complexity.ts
// Responsibility:   Moduł complexity.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: weryfikacja — pomiar złożoności cyklomatycznej.
 *
 * Moduł wyznacza złożoność cyklomatyczną poszczególnych funkcji i metod pliku kodu źródłowego,
 * zliczając punkty decyzji właściwe dla języka: instrukcje warunkowe, pętle, gałęzie wyboru,
 * obsługę wyjątków, operator warunkowy oraz operatory logiczne, z pominięciem komentarzy i napisów.
 * Rozpoznaje języki o składni nawiasowej, Pythona na podstawie wcięć oraz języki skryptowe
 * ze struktury kodu.
 *
 * Zależności: moduł ścieżek środowiska wykonawczego, moduł kontroli bezpieczeństwa rozpoznający
 * regiony i strukturę kodu oraz moduł analizy funkcji skryptowych programu.
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco Official; wszelkie prawa zastrzeżone.
 */

import { extname } from "node:path";
import { languageOf, maskNonCode, outline, scanRegions } from "../safety/index.ts";
import { scriptFunctions } from "./scriptscan.ts";

/** Złożoność cyklomatyczna jednej funkcji: 1 plus liczba punktów decyzji w jej własnym kodzie. */
interface FunctionComplexity {
  name: string;
  line: number;
  complexity: number;
}

type Counter = (code: string, text: string) => number;

const SCRIPT_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"]);
const PYTHON_EXTENSIONS = new Set([".py", ".pyi"]);
const TERNARY = "(?<![?])\\?(?![?.:,)\\]=>])";
const SCRIPT_DECISIONS = new RegExp("(?<![.\\w$])(?:if|for|while|case|catch)\\b|&&|\\|\\||\\?\\?|" + TERNARY, "g");
const C_DECISIONS = new RegExp("(?<![.\\w$])(?:if|elseif|for|foreach|while|case|catch)\\b|&&|\\|\\||\\?\\?|" + TERNARY, "g");
const GO_DECISIONS = /(?<![.\w])(?:if|for|case)\b|&&|\|\|/g;
const RUST_DECISIONS = /(?<![.\w])(?:if|while|for)\b|&&|=>/g;
const RUST_WILDCARD = /(?<!\w)_\s*=>/g;
const PYTHON_DECISIONS = /\b(?:if|elif|for|while|except|and|or)\b/g;
const PYTHON_CASE = /^case\b(?!\s*_\s*:).*:/;
const PYTHON_DEF = /^(?:async\s+)?def\s+(\w+)/;
const PYTHON_CLASS = /^class\s+(\w+)/;

function occurrences(code: string, pattern: RegExp): number {
  return code.match(pattern)?.length ?? 0;
}

/** Operator `||` w Rust; ten sam zapis po znaku otwierającym wyrażenie jest pustą listą parametrów domknięcia. */
function rustAlternatives(code: string, text: string): number {
  let count = 0;
  for (let index = code.indexOf("||"); index >= 0; index = code.indexOf("||", index + 2)) {
    const before = text.slice(0, index).trimEnd();
    if (!/(?:[(,{;]|(?<![=!<>])=|\bmove|\breturn)$/.test(before.slice(-8))) count += 1;
  }
  return count;
}

const COUNTERS: Record<string, Counter> = {
  ".go": (code) => occurrences(code, GO_DECISIONS),
  ".rs": (code, text) => occurrences(code, RUST_DECISIONS) - occurrences(code, RUST_WILDCARD) + rustAlternatives(code, text),
};

/** Funkcje i metody wskazane przez analizę struktury; domknięcia liczą się do funkcji nadrzędnej. */
function outlineFunctions(file: string, text: string, code: string, counter: Counter): FunctionComplexity[] {
  const found: FunctionComplexity[] = [];
  for (const element of outline(file, text)) {
    if (element.kind !== "function" && element.kind !== "method") continue;
    found.push({ name: element.path, line: element.line, complexity: 1 + counter(code.slice(element.start, element.end), text.slice(element.start, element.end)) });
  }
  return found;
}

interface PythonBlock {
  indent: number;
  name: string;
  line: number;
  callable: boolean;
  decisions: number;
}

interface PythonState {
  stack: PythonBlock[];
  found: FunctionComplexity[];
  /** Głębokość nawiasów przenoszona między wierszami; dodatnia oznacza wiersz kontynuacji. */
  depth: number;
  /** Prawda w wielowierszowym nagłówku `def`, do wiersza zakończonego dwukropkiem. */
  header: boolean;
}

function bracketBalance(line: string): number {
  return occurrences(line, /[([{]/g) - occurrences(line, /[)\]}]/g);
}

function pythonDecisions(line: string): number {
  return occurrences(line, PYTHON_DECISIONS) + (PYTHON_CASE.test(line) ? 1 : 0);
}

function closeBlocks(state: PythonState, indent: number): void {
  while (state.stack.length > 0 && (state.stack[state.stack.length - 1] as PythonBlock).indent >= indent) {
    const block = state.stack.pop() as PythonBlock;
    if (block.callable) state.found.push({ name: block.name, line: block.line, complexity: 1 + block.decisions });
  }
}

/** Treść po dwukropku kończącym nagłówek `def` w tym samym wierszu albo `null`, gdy nagłówek trwa dalej. */
function headerTail(line: string): string | null {
  let depth = 0;
  for (let index = 0; index < line.length; index += 1) {
    const char = line.charAt(index);
    if ("([{".includes(char)) depth += 1;
    else if (")]}".includes(char)) depth -= 1;
    else if (char === ":" && depth === 0) return line.slice(index + 1);
  }
  return null;
}

function openBlock(state: PythonState, line: string, indent: number, number: number): boolean {
  const name = PYTHON_DEF.exec(line)?.[1] ?? PYTHON_CLASS.exec(line)?.[1];
  if (name === undefined) return false;
  const callable = PYTHON_DEF.test(line);
  const qualified = [...state.stack.map((block) => block.name.split(".").pop() as string), name].join(".");
  const block: PythonBlock = { indent, name: qualified, line: number, callable, decisions: 0 };
  state.stack.push(block);
  const tail = callable ? headerTail(line) : "";
  state.header = tail === null;
  if (tail !== null) block.decisions += pythonDecisions(tail);
  return true;
}

function pythonLine(state: PythonState, raw: string, number: number): void {
  const line = raw.trim();
  if (line === "") return;
  const continued = state.depth > 0;
  state.depth = Math.max(0, state.depth + bracketBalance(line));
  if (state.header) {
    state.header = !(state.depth === 0 && line.endsWith(":"));
    return;
  }
  const indent = raw.length - raw.trimStart().length;
  if (!continued) closeBlocks(state, indent);
  if (!continued && openBlock(state, line, indent, number)) return;
  const owner = state.stack[state.stack.length - 1];
  if (owner?.callable === true) owner.decisions += pythonDecisions(line);
}

/** Funkcje Pythona według wcięć; funkcja zagnieżdżona jest liczona osobno, wyrażenie lambda z funkcją nadrzędną. */
function pythonFunctions(code: string): FunctionComplexity[] {
  const state: PythonState = { stack: [], found: [], depth: 0, header: false };
  for (const [index, raw] of code.split("\n").entries()) pythonLine(state, raw, index + 1);
  closeBlocks(state, 0);
  return state.found.sort((left, right) => left.line - right.line);
}

/**
 * Złożoność cyklomatyczna wszystkich funkcji pliku. Punkty decyzji: `if`, pętle, `case` bez gałęzi
 * domyślnej, `catch`, operator warunkowy oraz operatory `&&`, `||`, `??`; komentarze i napisy są pomijane.
 */
function functionComplexities(file: string, text: string): FunctionComplexity[] {
  const extension = extname(file).toLowerCase();
  const python = PYTHON_EXTENSIONS.has(extension);
  const code = maskNonCode(text, scanRegions(text, python ? "python" : languageOf(file)));
  if (python) return pythonFunctions(code);
  if (SCRIPT_EXTENSIONS.has(extension)) return scriptFunctions(text, code, (own) => occurrences(own, SCRIPT_DECISIONS));
  return outlineFunctions(file, text, code, COUNTERS[extension] ?? ((own) => occurrences(own, C_DECISIONS)));
}

/** Złożoność fragmentu kodu bez komentarzy i napisów: 1 plus liczba punktów decyzji. */
function complexityOf(code: string, python: boolean): number {
  return 1 + (python ? pythonDecisions(code) : occurrences(code, SCRIPT_DECISIONS));
}

export { functionComplexities, complexityOf };
export type { FunctionComplexity };

/*
 * (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
 * Licencja własnościowa Danaco Official; redystrybucja, modyfikacja i użycie poza warunkami licencji są zabronione.
 * Kontakt wsparcia: support@danaco-group.pl.
 * Koniec pliku.
 */

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
