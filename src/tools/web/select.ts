// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wyboru fragmentów wyniku. Odpowiada za sekcję według nagłówka, bloki pasujące do wyrażenia
// z kontekstem, wycinek JSON ścieżką, zwięzły albo wcięty zapis JSON oraz stronicowanie tekstu
// w granicach bajtów UTF-8.

import { WebError } from "./url.ts";
import type { Block } from "./renderer.ts";

// --- Limity wyboru ---
/** Limity: długość wzorca, przeszukiwana część bloku, próg zwięzłego JSON, podpowiedź sekcji. */
interface SelectLimits {
  findMaxLength: number;
  matchMaxChars: number;
  jsonPrettyMax: number;
  sectionHintHeadings: number;
  sectionHintChars: number;
}

/** Wzorzec z zagnieżdżonym kwantyfikatorem (ryzyko zawieszenia dopasowania). */
const NESTED_QUANTIFIER = /\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)\s*[+*{]/;

/** Normalizacja tekstu nagłówka do porównań: zwinięte białe znaki, bez wielkości liter. */
function normalize(value: string): string {
  return value.replace(/\s+/g, " ").trim().toLowerCase();
}

// --- Sekcja ---
/**
 * Sekcja od nagłówka o podanym tekście (najpierw dokładny, potem zawierający) do następnego
 * nagłówka tego samego lub wyższego poziomu; brak nagłówka to błąd no_match z listą dostępnych.
 */
function pickSection(blocks: Block[], wanted: string, limits: SelectLimits): Block[] {
  const key = normalize(wanted);
  const headings = blocks.map((block, index) => [index, block] as const).filter(([, block]) => block.level > 0);
  const chosen = headings.find(([, block]) => normalize(block.text) === key) ?? headings.find(([, block]) => normalize(block.text).includes(key));
  if (chosen === undefined) {
    const names = headings.slice(0, limits.sectionHintHeadings).map(([, block]) => '"' + block.text.slice(0, limits.sectionHintChars) + '"').join(", ");
    throw new WebError("no_match", "No section with the given heading was found.", names ? "Available headings: " + names + "." : "The page has no headings.");
  }
  const [start, heading] = chosen;
  let end = blocks.length;
  for (let index = start + 1; index < blocks.length; index++) {
    const block = blocks[index]!;
    if (block.level && block.level <= heading.level) {
      end = index;
      break;
    }
  }
  return blocks.slice(start, end);
}

// --- Wyrażenie find ---
/**
 * Kompiluje wzorzec bez wielkości liter; zbyt długi, z zagnieżdżonym kwantyfikatorem albo błędny
 * to invalid_argument.
 */
function compilePattern(pattern: string, limits: SelectLimits): RegExp {
  if (pattern.length > limits.findMaxLength) throw new WebError("invalid_argument", "The find expression is longer than " + limits.findMaxLength + " characters.");
  if (NESTED_QUANTIFIER.test(pattern)) throw new WebError("invalid_argument", "A find expression with nested quantifiers is rejected (risk of hanging).");
  try {
    return new RegExp(pattern, "i");
  } catch (failure) {
    throw new WebError("invalid_argument", "The find expression is invalid: " + (failure instanceof Error ? failure.message : String(failure)) + ".");
  }
}

/**
 * Bloki pasujące do wzorca z kontekstem ±`context` oraz liczba trafień; grupy rozdziela blok `…`.
 */
function pickMatches(blocks: Block[], pattern: string, context: number, limits: SelectLimits): [Block[], number] {
  const regex = compilePattern(pattern, limits);
  const hits = blocks.map((block, index) => (regex.test(block.text.slice(0, limits.matchMaxChars)) ? index : -1)).filter((index) => index >= 0);
  const wanted = new Set<number>();
  for (const hit of hits) for (let index = Math.max(0, hit - context); index < Math.min(blocks.length, hit + context + 1); index++) wanted.add(index);
  const result: Block[] = [];
  let previous: number | undefined;
  for (const index of [...wanted].sort((a, b) => a - b)) {
    if (previous !== undefined && index !== previous + 1) result.push({ level: 0, text: "…" });
    result.push(blocks[index]!);
    previous = index;
  }
  return [result, hits.length];
}

// --- Wycinek JSON ---
/** Człon ścieżki: `[n]`, `[*]`, `["klucz"]`, `['klucz']` albo nazwa bez kropek i nawiasów. */
const PATH_TOKEN = /\[(?:(-?\d+)|(\*)|"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')\]|([^.\[\]]+)/y;

/** Wartości wskazane jednym członem ścieżki dla każdej z bieżących wartości. */
function pathStep(values: unknown[], match: RegExpExecArray): unknown[] {
  const [, index, star, doubleQuoted, singleQuoted, name] = match;
  const key = name ?? doubleQuoted ?? singleQuoted ?? "";
  const selected: unknown[] = [];
  for (const value of values) {
    if (star !== undefined) {
      if (Array.isArray(value)) selected.push(...value);
      else if (typeof value === "object" && value !== null) selected.push(...Object.values(value));
    } else if (index !== undefined) {
      const position = Number(index);
      if (Array.isArray(value) && -value.length <= position && position < value.length) selected.push(value.at(position));
    } else if (typeof value === "object" && value !== null && !Array.isArray(value) && key in value) selected.push((value as Record<string, unknown>)[key]);
  }
  return selected;
}

/**
 * Wycinek JSON ścieżką `a.b[0].c`, `items[*].name`, `["klucz z kropką"]` z opcjonalnym `$`; człon
 * `[*]` daje listę, pusta ścieżka wynikowa to no_match, zła składnia to invalid_argument z pozycją.
 */
function jsonSelect(data: unknown, path: string): unknown {
  let text = path.trim();
  if (text.startsWith("$")) text = text.slice(1);
  text = text.replace(/^\.+/, "");
  let values: unknown[] = [data];
  let position = 0;
  let wildcard = false;
  while (position < text.length) {
    if (text[position] === ".") {
      position++;
      continue;
    }
    PATH_TOKEN.lastIndex = position;
    const match = PATH_TOKEN.exec(text);
    if (!match) throw new WebError("invalid_argument", "The json_path is invalid at position " + (position + 1) + ".");
    position = PATH_TOKEN.lastIndex;
    if (match[2] !== undefined) wildcard = true;
    values = pathStep(values, match);
    if (values.length === 0) throw new WebError("no_match", "The json_path does not point to any value.");
  }
  return wildcard ? values : values[0];
}

/**
 * Zapis JSON: napis bez zmian, struktura zwięźle powyżej progu, inaczej z wcięciem jednej spacji.
 */
function dumpJson(value: unknown, prettyMax: number): string {
  if (typeof value === "string") return value;
  const compact = JSON.stringify(value) ?? "null";
  return compact.length > prettyMax ? compact : (JSON.stringify(value, null, 1) ?? "null");
}

// --- Stronicowanie ---
/**
 * Fragment tekstu w bajtach UTF-8: fragment, następny offset (0 na końcu), pominięte wiersze,
 * rozmiar całości.
 */
interface Page {
  chunk: string;
  nextOffset: number;
  omitted: number;
  total: number;
}

/**
 * Wycina fragment tekstu w granicach bajtów UTF-8 od `offset`; cięcie na granicy znaku, a gdy to
 * możliwe (w drugiej połowie fragmentu) na końcu wiersza. Offset poza wynikiem to invalid_argument.
 */
function paginate(text: string, offset: number, maxBytes: number): Page {
  const data = Buffer.from(text, "utf-8");
  const total = data.length;
  if (offset < 0 || (total > 0 && offset >= total && offset > 0)) throw new WebError("invalid_argument", "Field offset is beyond the result (" + total + " B).");
  let start = offset;
  while (start < total && (data[start]! & 0xc0) === 0x80) start++;
  let end = Math.min(total, start + Math.max(1, maxBytes));
  let nextOffset = 0;
  let omitted = 0;
  if (end < total) {
    while (end > start && (data[end]! & 0xc0) === 0x80) end--;
    const newline = data.lastIndexOf(0x0a, end - 1);
    if (newline !== -1 && newline >= start + Math.floor(maxBytes / 2)) {
      end = newline;
      nextOffset = end + 1;
    } else nextOffset = end;
    omitted = countNewlines(data, nextOffset) + 1;
  }
  return { chunk: data.subarray(start, end).toString("utf-8"), nextOffset, omitted, total };
}

/** Liczba znaków nowej linii od podanej pozycji do końca bufora. */
function countNewlines(data: Buffer, from: number): number {
  let count = 0;
  for (let index = from; index < data.length; index++) if (data[index] === 0x0a) count++;
  return count;
}

export { pickSection, compilePattern, pickMatches, jsonSelect, dumpJson, paginate };
export type { SelectLimits, Page };
