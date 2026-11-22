// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: files/lines (program files, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł wyznacza przedziały wierszy pliku na podstawie selektorów
//   odczytu (okno przesunięcia i liczby wierszy, zakresy, końcówka pliku, otoczenie
//   dopasowania wzorca oraz element strukturalny) i składa z nich wiersze wyniku, w tym
//   zarys struktury pliku dopasowany do budżetu znaków.
// Zależności: klasa błędu i typ kontekstu z sektora rdzenia narzędzi, funkcje opisu
//   elementów strukturalnych z programu bezpieczeństwa oraz moduły `common` i `loader`
//   tego programu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ToolError } from "../core/index.ts";
import type { ToolContext } from "../core/index.ts";
import { describeElement, findElement, structureFormat } from "../safety/index.ts";
import type { Element, ElementKind } from "../safety/index.ts";
import { integerOf, invalid, textOf } from "./common.ts";
import type { Input } from "./common.ts";
import { elementsOf } from "./loader.ts";
import type { LoadedFile } from "./loader.ts";

/** Przedział wierszy od 1, obustronnie domknięty. */
type Span = [number, number];

/** Wiersz wyniku z numerem ostatniego wiersza pliku, który obejmuje (0 dla wiersza pomocniczego). */
interface Row {
  text: string;
  last: number;
}

/** Wynik wyboru zakresu wierszy: przedziały, opis celu, przesunięcie kolejnej strony i znacznik celowości. */
interface Selection {
  spans: Span[];
  /** Opis celu w nagłówku wyniku (element, liczba trafień); pusty dla zwykłego okna. */
  label: string;
  /** Numer pierwszego wiersza poza oknem `offset`/`limit` albo `null`. */
  nextOffset: number | null;
  /** Prawda, gdy zakres wskazał selektor, a nie domyślne okno od początku pliku. */
  targeted: boolean;
}

const LINE_SELECTORS: readonly string[] = ["ranges", "tail", "around", "symbol", "section", "key", "cell", "json_path"];
const SYMBOL_KINDS: readonly ElementKind[] = ["function", "method", "class", "type", "variable", "property"];
const KEY_KINDS: readonly ElementKind[] = ["key", "item", "table"];
const CODE_OUTLINE_KINDS: readonly ElementKind[] = ["function", "method", "class", "type"];
const AROUND_SPANS_MAX = 200;

/** Nazwy selektorów podanych w wywołaniu; więcej niż jeden jest błędem. */
function activeSelector(args: Input): string | null {
  const active = LINE_SELECTORS.filter((name) => args[name] !== undefined && args[name] !== null);
  if (active.length > 1) throw invalid("Podano kilka selektorów naraz: " + active.join(", ") + ".", "Zakres wybiera jeden selektor; wiele zakresów jednym wywołaniem przyjmuje pole targets.");
  return active[0] ?? null;
}

/**
 * Scala przedziały wierszy nałożone lub stykające się w rozłączny, uporządkowany zbiór przedziałów.
 *
 * @param spans Lista przedziałów wierszy w dowolnej kolejności.
 * @returns Lista rozłącznych przedziałów uporządkowanych rosnąco według początku.
 */
function mergeSpans(spans: Span[]): Span[] {
  const sorted = [...spans].sort((a, b) => a[0] - b[0]);
  const merged: Span[] = [];
  for (const span of sorted) {
    const previous = merged[merged.length - 1];
    if (previous !== undefined && span[0] <= previous[1] + 1) previous[1] = Math.max(previous[1], span[1]);
    else merged.push([span[0], span[1]]);
  }
  return merged;
}

function rangeSpans(value: unknown, total: number): Span[] {
  if (!Array.isArray(value) || value.length === 0) throw invalid("Pole ranges wymaga tablicy przedziałów [[od, do], ...].");
  const spans: Span[] = [];
  for (const item of value) {
    const [from, to] = Array.isArray(item) ? (item as unknown[]) : [];
    if (typeof from !== "number" || typeof to !== "number" || from < 1 || to < from) throw invalid("Przedział w ranges musi mieć postać [od, do] z 1 ≤ od ≤ do.");
    if (from <= total) spans.push([Math.trunc(from), Math.min(total, Math.trunc(to))]);
  }
  return mergeSpans(spans);
}

function aroundSpans(value: unknown, lines: readonly string[]): { spans: Span[]; hits: number } {
  const options = (typeof value === "object" && value !== null ? value : {}) as Input;
  const pattern = textOf(options, "pattern");
  if (pattern === undefined) throw invalid("Pole around wymaga wzorca: {pattern: wyrażenie regularne, context: liczba wierszy}.");
  const margin = Math.min(100, Math.max(0, integerOf(options, "context", 3)));
  let expression: RegExp;
  try {
    expression = new RegExp(pattern);
  } catch (failure) {
    throw invalid("Niepoprawne wyrażenie regularne w around: " + (failure as Error).message + ".");
  }
  const spans: Span[] = [];
  let hits = 0;
  lines.forEach((line, index) => {
    if (!expression.test(line)) return;
    hits += 1;
    if (spans.length < AROUND_SPANS_MAX) spans.push([Math.max(1, index + 1 - margin), Math.min(lines.length, index + 1 + margin)]);
  });
  return { spans: mergeSpans(spans), hits };
}

/** Odnajduje element strukturalny pliku wskazany selektorem `symbol`, `section` albo `key`. */
function structuralElement(context: ToolContext, file: LoadedFile, selector: string, value: string): Element {
  if (structureFormat(file.path) === null) throw new ToolError("unsupported_structure", "Format pliku nie ma rozpoznawanej struktury: " + file.path + ".", "Zakres wskażą around albo ranges.");
  const kinds = selector === "symbol" ? SYMBOL_KINDS : selector === "key" ? KEY_KINDS : (["section"] as const);
  const pool = elementsOf(context, file).filter((element) => kinds.includes(element.kind));
  const name = selector === "section" ? value.replace(/^#+\s*/, "") : value;
  return findElement(pool, name);
}

function windowSelection(args: Input, total: number, defaultLimit: number): Selection {
  const from = Math.max(1, integerOf(args, "offset", 1));
  const count = Math.max(1, integerOf(args, "limit", defaultLimit));
  if (total === 0) return { spans: [], label: "", nextOffset: null, targeted: false };
  if (from > total) throw new ToolError("out_of_range", "Plik ma " + String(total) + " wierszy, a offset wynosi " + String(from) + ".");
  const to = Math.min(total, from + count - 1);
  return { spans: [[from, to]], label: "", nextOffset: to < total ? to + 1 : null, targeted: args["offset"] !== undefined || args["limit"] !== undefined };
}

/** Wyznacza przedziały wierszy dla selektora wywołania; bez selektora zwraca okno `offset`/`limit`. */
function selectLines(context: ToolContext, file: LoadedFile, args: Input, defaultLimit: number): Selection {
  const selector = activeSelector(args);
  const total = file.lines.length;
  if (selector === null) return windowSelection(args, total, defaultLimit);
  if (selector === "ranges") return { spans: rangeSpans(args["ranges"], total), label: "", nextOffset: null, targeted: true };
  if (selector === "tail") {
    const count = Math.max(1, integerOf(args, "tail", 1));
    return { spans: total === 0 ? [] : [[Math.max(1, total - count + 1), total]], label: "", nextOffset: null, targeted: true };
  }
  if (selector === "around") {
    const found = aroundSpans(args["around"], file.lines);
    return { spans: found.spans, label: "trafień: " + String(found.hits), nextOffset: null, targeted: true };
  }
  const element = structuralElement(context, file, selector, String(args[selector]));
  return { spans: [[element.line, Math.min(total, element.endLine)]], label: describeElement(element).replace(/ \(w\. [^)]*\)$/, ""), nextOffset: null, targeted: true };
}

/**
 * Przycina pojedynczy wiersz do zadanej liczby znaków, dopisując informację o liczbie pominiętych znaków.
 *
 * @param line Treść wiersza.
 * @param lineMax Maksymalna liczba znaków wiersza w wyniku.
 * @returns Wiersz oryginalny albo przycięty z adnotacją o liczbie pominiętych znaków.
 */
function clip(line: string, lineMax: number): string {
  return line.length <= lineMax ? line : line.slice(0, lineMax) + "…[+" + String(line.length - lineMax) + " zn.]";
}

function numberedSpan(lines: readonly string[], span: Span, lineMax: number, rows: Row[]): void {
  let index = span[0];
  while (index <= span[1]) {
    const line = lines[index - 1] ?? "";
    let end = index;
    if (line === "") while (end < span[1] && lines[end] === "") end += 1;
    rows.push({ text: (end > index ? String(index) + "–" + String(end) : String(index)) + "│" + clip(line, lineMax), last: end });
    index = end + 1;
  }
}

/**
 * Zamienia przedziały na wiersze wyniku. Z numeracją wiersz ma postać `12│treść`, a seria pustych wierszy
 * jest zwijana do `13–15│`; bez numeracji treść jest dosłowna, a przerwy między przedziałami oznacza `…`.
 */
function renderSpans(lines: readonly string[], spans: readonly Span[], numbers: boolean, lineMax: number): Row[] {
  const rows: Row[] = [];
  spans.forEach((span, position) => {
    if (numbers) return numberedSpan(lines, span, lineMax, rows);
    if (position > 0) rows.push({ text: "…", last: 0 });
    for (let index = span[0]; index <= span[1]; index += 1) rows.push({ text: clip(lines[index - 1] ?? "", lineMax), last: index });
  });
  return rows;
}

/**
 * Formatuje listę przedziałów wierszy jako zwięzły napis rozdzielony przecinkami.
 *
 * @param spans Lista przedziałów wierszy.
 * @returns Napis postaci `od-do` dla przedziałów wielowierszowych albo samego numeru dla pojedynczego wiersza.
 */
function spansText(spans: readonly Span[]): string {
  return spans.map((span) => (span[0] === span[1] ? String(span[0]) : String(span[0]) + "–" + String(span[1]))).join(",");
}

function outlineRow(element: Element): string {
  const range = element.line === element.endLine ? String(element.line) : String(element.line) + "–" + String(element.endLine);
  const indent = " ".repeat(element.depth);
  if (element.kind === "section") return range + " " + "#".repeat(element.depth + 1) + " " + element.name;
  if (KEY_KINDS.includes(element.kind)) return range + " " + indent + element.name;
  return range + " " + indent + element.kind + " " + element.name;
}

/** Wiersze zarysu `wiersze rodzaj nazwa`; `symbolsOnly` zostawia funkcje, metody, klasy i typy. */
function outlineRows(elements: readonly Element[], symbolsOnly: boolean, maxDepth = 99): string[] {
  return elements.filter((element) => element.depth <= maxDepth && (!symbolsOnly || CODE_OUTLINE_KINDS.includes(element.kind))).map(outlineRow);
}

/** Zarys mieszczący się w budżecie znaków: najpierw odpadają głębsze poziomy, potem końcowe wiersze. */
function fitOutline(elements: readonly Element[], budget: number): string[] {
  const visible = elements.filter((element) => element.kind !== "property");
  for (const depth of [2, 1, 0]) {
    const rows = outlineRows(visible, false, depth);
    if (rows.join("\n").length <= budget) return rows;
  }
  const rows = outlineRows(visible, false, 0);
  const kept: string[] = [];
  let used = 0;
  for (const row of rows) {
    if (used + row.length + 1 > budget - 8) break;
    kept.push(row);
    used += row.length + 1;
  }
  if (kept.length < rows.length) kept.push("…+" + String(rows.length - kept.length));
  return kept;
}

export { LINE_SELECTORS, activeSelector, mergeSpans, selectLines, renderSpans, spansText, outlineRows, fitOutline, clip };
export type { Span, Row, Selection };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
