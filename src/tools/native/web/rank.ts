// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: web/rank (program web narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł porządkuje bloki treści według trafności dla zapytania,
//   normalizuje wyrazy, rozpoznaje ich odmiany oraz wyznacza miary nasycenia terminami i
//   długości tekstu wpływające na wynik rankingu.
// Zależności: typ bloku z modułu `renderer` programu web.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { Block } from "./renderer.ts";

const WORD = /[\p{L}\p{N}]+/gu;
const DIACRITICS = /\p{M}/gu;
const MARKDOWN_LINK = /(!?)\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g;
const HEADING_LINE = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const FENCE_LINE = /^\s*(```|~~~)/;
const TERM_SATURATION = 1.2;
const LENGTH_WEIGHT = 0.75;

/** Najmniejsza długość wspólnego początku i największa długość końcówki odmian tego samego wyrazu. */
const SHARED_MIN = 4;
const ENDING_MAX = 4;
/** Przy dłuższym wspólnym początku dopuszczalna jest dłuższa końcówka (install i installation). */
const LONG_SHARED_MIN = 6;
const LONG_ENDING_MAX = 5;

/**
 * Dzieli tekst na słowa i sprowadza je do postaci porównawczej: małe litery, bez znaków diakrytycznych.
 *
 * @param text Tekst do podziału.
 * @returns Tablica słów w postaci porównawczej.
 */
function terms(text: string): string[] {
  return (text.match(WORD) ?? []).map((word) => word.toLowerCase().normalize("NFKD").replace(DIACRITICS, "").replace(/ł/g, "l"));
}

/** Czy słowa są odmianami tego samego wyrazu: wspólny początek i krótkie końcówki. */
function related(left: string, right: string): boolean {
  if (left === right) return true;
  const shorter = Math.min(left.length, right.length);
  let shared = 0;
  while (shared < shorter && left[shared] === right[shared]) shared++;
  const ending = Math.max(left.length, right.length) - shared;
  return (shared >= SHARED_MIN && ending <= ENDING_MAX) || (shared >= LONG_SHARED_MIN && ending <= LONG_ENDING_MAX);
}

interface Passage {
  index: number;
  heading: number;
  counts: Map<string, number>;
  length: number;
}

/** Akapity z licznikami słów; słowa nagłówka sekcji liczą się do każdego jej akapitu. */
function passages(blocks: Block[]): Passage[] {
  const list: Passage[] = [];
  let heading = -1;
  blocks.forEach((block, index) => {
    if (block.level > 0) {
      heading = index;
      return;
    }
    const words = [...terms(block.text), ...(heading >= 0 ? terms(blocks[heading]!.text) : [])];
    const counts = new Map<string, number>();
    for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1);
    list.push({ index, heading, counts, length: words.length });
  });
  return list;
}

/** Ocena BM25 akapitu: `counts` to wystąpienia kolejnych słów zapytania, `frequency` liczba akapitów z danym słowem. */
function score(counts: number[], frequency: number[], length: number, total: number, average: number): number {
  let sum = 0;
  counts.forEach((count, term) => {
    if (count === 0) return;
    const containing = frequency[term] ?? 0;
    const rarity = Math.log(1 + (total - containing + 0.5) / (containing + 0.5));
    sum += (rarity * count * (TERM_SATURATION + 1)) / (count + TERM_SATURATION * (1 - LENGTH_WEIGHT + (LENGTH_WEIGHT * length) / average));
  });
  return sum;
}

/**
 * Wybiera najtrafniejsze akapity dla zapytania (ranking BM25, słowa dopasowane wraz z odmianami)
 * i zwraca je w kolejności dokumentu, każdy poprzedzony nagłówkiem swojej sekcji; przerwy oznacza
 * blok `…`. Drugi element to liczba wybranych akapitów (0, gdy żaden nie zawiera słów zapytania).
 */
function rankBlocks(blocks: Block[], query: string, limit: number): [Block[], number] {
  const wanted = [...new Set(terms(query))];
  const list = passages(blocks);
  if (wanted.length === 0 || list.length === 0) return [[], 0];
  const vocabulary = new Set(list.flatMap((passage) => [...passage.counts.keys()]));
  const families = wanted.map((term) => [...vocabulary].filter((word) => related(term, word)));
  const hits = list.map((passage) => families.map((family) => family.reduce((sum, word) => sum + (passage.counts.get(word) ?? 0), 0)));
  const frequency = families.map((_, term) => hits.filter((row) => (row[term] ?? 0) > 0).length);
  const average = Math.max(1, list.reduce((sum, passage) => sum + passage.length, 0) / list.length);
  const ranked = list.map((passage, index) => ({ passage, value: score(hits[index] ?? [], frequency, passage.length, list.length, average) })).filter((item) => item.value > 0);
  ranked.sort((left, right) => right.value - left.value || left.passage.index - right.passage.index);
  const chosen = ranked.slice(0, Math.max(1, limit)).map((item) => item.passage).sort((left, right) => left.index - right.index);
  const result: Block[] = [];
  let heading = -1;
  let previous = -1;
  for (const passage of chosen) {
    if (passage.heading !== heading && passage.heading >= 0) result.push(blocks[passage.heading]!);
    else if (previous >= 0 && passage.index !== previous + 1) result.push({ level: 0, text: "…" });
    result.push(blocks[passage.index]!);
    heading = passage.heading;
    previous = passage.index;
  }
  return [result, chosen.length];
}

/** Zamienia odnośniki markdown w tekście na przypisy `tekst[n]` z wykazem adresów bez powtórzeń. */
function footnoteLinks(text: string): string {
  const urls: string[] = [];
  const body = text.replace(MARKDOWN_LINK, (whole: string, image: string, label: string, url: string) => {
    if (image) return whole;
    let number = urls.indexOf(url) + 1;
    if (number === 0) number = urls.push(url);
    return label + "[" + number + "]";
  });
  return urls.length === 0 ? body : body + "\n\n" + urls.map((url, index) => "[" + (index + 1) + "] " + url).join("\n");
}

/** Bloki dokumentu markdown: nagłówki `#` poza blokami kodu i akapity rozdzielone pustym wierszem. */
function markdownBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  let buffer: string[] = [];
  let fenced = false;
  const flush = (): void => {
    if (buffer.some((line) => line.trim())) blocks.push({ level: 0, text: buffer.join("\n") });
    buffer = [];
  };
  for (const line of text.split("\n")) {
    if (FENCE_LINE.test(line)) fenced = !fenced;
    const heading = fenced ? null : HEADING_LINE.exec(line);
    if (heading) {
      flush();
      blocks.push({ level: heading[1]!.length, text: heading[2]! });
    } else if (!fenced && line.trim() === "") flush();
    else buffer.push(line);
  }
  flush();
  return blocks;
}

/** Nagłówki z liczbą znaków sekcji: treść do następnego nagłówka tego samego albo wyższego poziomu. */
function sectionSizes(blocks: Block[]): Array<[Block, number]> {
  const sizes: Array<[Block, number]> = [];
  blocks.forEach((block, index) => {
    if (block.level === 0) return;
    let chars = 0;
    for (let next = index + 1; next < blocks.length; next++) {
      const other = blocks[next]!;
      if (other.level > 0 && other.level <= block.level) break;
      chars += other.text.length;
    }
    sizes.push([block, chars]);
  });
  return sizes;
}

export { terms, related, rankBlocks, footnoteLinks, markdownBlocks, sectionSizes };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
