// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: web/select (program web narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł wybiera fragmenty treści: sekcję wyznaczoną nagłówkiem, akapity
//   dopasowane do wzorca oraz wartości wskazane ścieżką w dokumencie JSON, i zgłasza błąd
//   braku dopasowania wraz z podpowiedzią dostępnych nagłówków.
// Zależności: klasa błędu z modułu `url` oraz typ bloku z modułu `renderer` programu web.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { WebError } from "./url.ts";
import type { Block } from "./renderer.ts";

/**
 * Limity wyboru fragmentów treści: pole `findMaxLength` ogranicza długość wzorca
 * wyszukiwania, pole `matchMaxChars` wielkość przeszukiwanego obszaru, pole `jsonPrettyMax`
 * próg sformatowanego zapisu JSON, a pola `sectionHintHeadings` oraz `sectionHintChars`
 * liczbę i długość nagłówków w podpowiedzi przy braku dopasowania.
 */
interface SelectLimits {
  findMaxLength: number;
  matchMaxChars: number;
  jsonPrettyMax: number;
  sectionHintHeadings: number;
  sectionHintChars: number;
}

const NESTED_QUANTIFIER = /\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)\s*[+*{]/;

/** Normalizacja tekstu nagłówka do porównań: zwinięte białe znaki, bez wielkości liter. */
function normalize(value: string): string {
  return value.replace(/\s+/g, " ").trim().toLowerCase();
}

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
    throw new WebError("no_match", "Nie znaleziono sekcji o podanym nagłówku.", names ? "Dostępne nagłówki: " + names + "." : "Strona nie ma nagłówków.");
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

/**
 * Kompiluje wzorzec bez wielkości liter; zbyt długi, z zagnieżdżonym kwantyfikatorem albo błędny
 * to invalid_argument.
 */
function compilePattern(pattern: string, limits: SelectLimits): RegExp {
  if (pattern.length > limits.findMaxLength) throw new WebError("invalid_argument", "Wyrażenie jest dłuższe niż " + limits.findMaxLength + " znaków.");
  if (NESTED_QUANTIFIER.test(pattern)) throw new WebError("invalid_argument", "Wyrażenie z zagnieżdżonymi kwantyfikatorami jest odrzucane (ryzyko zawieszenia).");
  try {
    return new RegExp(pattern, "i");
  } catch (failure) {
    throw new WebError("invalid_argument", "Wyrażenie jest niepoprawne: " + (failure instanceof Error ? failure.message : String(failure)) + ".");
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

const PATH_TOKEN = /\[(?:(-?\d+)|(\*)|"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')\]|([^.\[\]]+)/y;

/** Wszystkie elementy listy albo wartości obiektu (człon `[*]`). */
function everyChild(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  return typeof value === "object" && value !== null ? Object.values(value) : [];
}

function childAt(value: unknown, position: number): unknown[] {
  return Array.isArray(value) && -value.length <= position && position < value.length ? [value.at(position)] : [];
}

function childNamed(value: unknown, key: string): unknown[] {
  if (typeof value !== "object" || value === null || Array.isArray(value) || !(key in value)) return [];
  return [(value as Record<string, unknown>)[key]];
}

/** Wartości wskazane jednym członem ścieżki dla każdej z bieżących wartości. */
function pathStep(values: unknown[], match: RegExpExecArray): unknown[] {
  const [, index, star, doubleQuoted, singleQuoted, name] = match;
  const key = name ?? doubleQuoted ?? singleQuoted ?? "";
  if (star !== undefined) return values.flatMap((value) => everyChild(value));
  if (index !== undefined) return values.flatMap((value) => childAt(value, Number(index)));
  return values.flatMap((value) => childNamed(value, key));
}

/**
 * Wycinek JSON ścieżką `a.b[0].c`, `items[*].name`, `["klucz z kropką"]` z opcjonalnym `$`; człon
 * `[*]` daje listę, pusta ścieżka wynikowa to no_match, zła składnia to invalid_argument z
 * pozycją.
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
    if (!match) throw new WebError("invalid_argument", "Pole json_path jest niepoprawne na pozycji " + (position + 1) + ".");
    position = PATH_TOKEN.lastIndex;
    if (match[2] !== undefined) wildcard = true;
    values = pathStep(values, match);
    if (values.length === 0) throw new WebError("no_match", "Pole json_path nie wskazuje żadnej wartości.");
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

export { pickSection, compilePattern, pickMatches, jsonSelect, dumpJson };
export type { SelectLimits };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
