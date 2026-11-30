// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: files/write/target (program files, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł wyznacza i rozwiązuje cele strukturalne zmiany w narzędziach zapisu:
//   odnajduje element pliku wskazany symbolem, kluczem, sekcją albo komórką, ustala zakres
//   wartości klucza oraz zakres usunięcia elementu, a także utrzymuje pamięć podręczną wykazu
//   elementów pliku. Udostępnia także definicję parametru celu zgodną z protokołem.
// Zależności: moduł `node:path`, klasa błędu i typ schematu z sektora rdzenia narzędzi oraz
//   funkcje analizy struktury i typy elementów z programu bezpieczeństwa.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { extname } from "node:path";
import { ToolError } from "../../core/index.ts";
import type { JsonSchemaProperty } from "../../core/index.ts";
import { findElement, outline, sha256, structureFormat } from "../../safety/index.ts";
import type { Element, ElementKind } from "../../safety/index.ts";

/** Cel strukturalny zmiany wskazany w wywołaniu; wypełnione jest dokładnie jedno pole. */
interface TargetSpec {
  symbol?: string;
  key?: string;
  section?: string;
  cell?: string | number;
}

/** Typ dotyczy: grupa celów strukturalnych wyznaczająca zbiór rozpatrywanych rodzajów elementów: symbol, klucz albo sekcja. */
type TargetGroup = "symbol" | "key" | "section";

const GROUPS: Readonly<Record<TargetGroup, readonly ElementKind[]>> = {
  symbol: ["function", "class", "method", "property", "variable", "type"],
  key: ["key", "item", "table"],
  section: ["section"],
};
const CACHE_MAX = 64;
const outlines = new Map<string, Element[]>();

/** Stała dotyczy: definicja parametru celu strukturalnego zmiany zgodna z protokołem, z opisami dozwolonych pól. */
const TARGET: JsonSchemaProperty = {
  type: "object",
  properties: {
    symbol: { type: "string", minLength: 1, description: "Funkcja, klasa albo metoda: nazwa albo ścieżka Klasa.metoda. Domyślnie brak." },
    key: { type: "string", minLength: 1, description: "Klucz JSON, YAML albo TOML: ścieżka a.b[0].c. Domyślnie brak." },
    section: { type: "string", minLength: 1, description: "Sekcja Markdown: tytuł albo ścieżka Tytuł > Podtytuł. Domyślnie brak." },
    cell: { type: ["string", "integer"], description: "Komórka notebooka: numer od 0 albo identyfikator; zmiana dotyczy źródła komórki. Domyślnie brak." },
  },
  additionalProperties: false,
  description: "Cel strukturalny zmiany: {symbol}, {key}, {section} albo {cell}; granice wyznacza narzędzie. Domyślnie brak.",
};

/** Wykaz elementów pliku z pamięci podręcznej procesu, kluczem jest skrót treści i rozszerzenie. */
function cachedOutline(path: string, text: string): Element[] {
  const key = extname(path).toLowerCase() + ":" + sha256(text);
  const known = outlines.get(key);
  if (known !== undefined) return known;
  const elements = outline(path, text);
  if (outlines.size >= CACHE_MAX) outlines.delete(outlines.keys().next().value as string);
  outlines.set(key, elements);
  return elements;
}

/**
 * Sprawdza i odczytuje specyfikację celu strukturalnego z surowej wartości wejściowej.
 *
 * @param raw Surowa wartość celu; wartość nieokreślona zwraca brak celu.
 * @param label Opcjonalny przedrostek komunikatów błędu wskazujący położenie celu.
 * @returns Specyfikacja celu z dokładnie jednym polem albo wartość `undefined`, gdy celu nie podano.
 * @throws Błąd argumentu, gdy cel nie jest obiektem albo nie zawiera dokładnie jednego dozwolonego pola.
 */
function parseTarget(raw: unknown, label = ""): TargetSpec | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "object" || Array.isArray(raw)) throw new ToolError("invalid_argument", label + "target musi być obiektem z jednym polem: symbol, key, section albo cell.");
  const spec = raw as TargetSpec;
  const given = (["symbol", "key", "section", "cell"] as const).filter((name) => spec[name] !== undefined);
  if (given.length !== 1) throw new ToolError("invalid_argument", label + "target wymaga dokładnie jednego pola: symbol, key, section albo cell.");
  return spec;
}

function targetGroup(spec: TargetSpec): TargetGroup {
  if (spec.symbol !== undefined) return "symbol";
  return spec.key !== undefined ? "key" : "section";
}

/** Odnajduje element wskazany celem; brak i niejednoznaczność zgłasza warstwa bezpieczeństwa z wykazem kandydatów. */
function resolveTarget(path: string, text: string, spec: TargetSpec): Element {
  if (structureFormat(path) === null) throw new ToolError("unsupported_target", "Plik nie ma formatu z elementami strukturalnymi: " + path + ".", "Użyj old_string albo line_range.");
  const group = targetGroup(spec);
  const selector = String(spec[group]);
  const pool = cachedOutline(path, text).filter((element) => GROUPS[group].includes(element.kind));
  if (pool.length === 0) throw new ToolError("element_not_found", "Plik nie zawiera elementów rodzaju " + group + ": " + path + ".");
  return findElement(pool, selector);
}

/** Funkcja dotyczy: najgłębszy element zawierający w całości zakres znaków. */
function deepestContaining(elements: readonly Element[], start: number, end: number): Element | undefined {
  let best: Element | undefined;
  for (const element of elements) {
    if (element.start <= start && end <= element.end && (best === undefined || element.depth >= best.depth)) best = element;
  }
  return best;
}

const VALUE_HEADS: Readonly<Record<string, RegExp>> = {
  json: /^\s*"(?:[^"\\]|\\.)*"\s*:\s*/,
  yaml: /^\s*(?:-\s+)?(?:"[^"\n]*"|'[^'\n]*'|[^:\n]+):[ \t]*/,
  toml: /^\s*[^=\n[]+=[ \t]*/,
};

/** Długość jednowierszowej wartości YAML albo TOML bez komentarza kończącego wiersz i odstępu przed nim; znak `#` w napisie nie jest komentarzem. */
function valueLength(value: string, format: string): number {
  if ((format !== "yaml" && format !== "toml") || value.includes("\n")) return value.length;
  let quote = "";
  for (let index = 0; index < value.length; index += 1) {
    const char = value.charAt(index);
    if (quote !== "") {
      if (char === "\\" && quote === '"') index += 1;
      else if (char === quote) quote = "";
    } else if (char === '"' || char === "'") quote = char;
    else if (char === "#" && (format === "toml" || index === 0 || /\s/.test(value.charAt(index - 1)))) return value.slice(0, index).trimEnd().length;
  }
  return value.length;
}

/** Funkcja dotyczy: zakres wartości klucza (bez nazwy klucza, komentarza kończącego wiersz i końca wiersza); dla pozostałych elementów zakres całego elementu. */
function valueRange(path: string, text: string, element: Element): [number, number] {
  const format = structureFormat(path) ?? "";
  const head = element.kind === "key" ? VALUE_HEADS[format]?.exec(text.slice(element.start, element.end)) : null;
  let end = element.end;
  if (head === null || head === undefined) return [element.start, end];
  const start = element.start + head[0].length;
  while (end > start && /[\r\n]/.test(text.charAt(end - 1))) end -= 1;
  return [start, start + valueLength(text.slice(start, end), format)];
}

/** Funkcja dotyczy: zakres do usunięcia elementu: w JSON z sąsiednim przecinkiem i wierszem, w pozostałych formatach z jednym pustym wierszem poniżej. */
function removalRange(path: string, text: string, element: Element): [number, number] {
  if (structureFormat(path) !== "json") {
    const blank = /^[ \t]*\r?\n/.exec(text.slice(element.end));
    return [element.start, element.end + (blank === null ? 0 : blank[0].length)];
  }
  const after = /^\s*,/.exec(text.slice(element.end));
  const lineStart = text.lastIndexOf("\n", element.start - 1) + 1;
  const start = text.slice(lineStart, element.start).trim() === "" ? lineStart : element.start;
  if (after !== null) {
    const tail = /^[ \t]*\r?\n/.exec(text.slice(element.end + after[0].length));
    return [start, element.end + after[0].length + (tail === null ? 0 : tail[0].length)];
  }
  const before = /,\s*$/.exec(text.slice(0, element.start));
  return [before === null ? start : element.start - before[0].length, element.end];
}

export { TARGET, cachedOutline, deepestContaining, parseTarget, removalRange, resolveTarget, valueRange };
export type { TargetSpec };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
