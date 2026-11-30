// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: web/tables (program web narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł wydobywa tabele z drzewa HTML i zapisuje je w postaci markdown,
//   obejmując tekst komórek, nagłówki oraz scalanie kolumn w granicach ustalonych limitów.
// Zależności: moduły `html` i `renderer` programu web.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { BLOCK_TAGS, HEADINGS, IGNORED_TAGS } from "./html.ts";
import type { HtmlNode } from "./html.ts";
import { HEADING_ANCHOR, WS, tableRows } from "./renderer.ts";

/**
 * Limity renderowania tabel: pole `cellMax` ogranicza długość tekstu komórki, pole
 * `headingMax` długość tekstu nagłówka, a pole `colspanMax` górną wartość scalania kolumn
 * (atrybut colspan) uwzględnianą przy budowie tabeli markdown.
 */
interface TableLimits {
  cellMax: number;
  headingMax: number;
  colspanMax: number;
}

const SEPARATING = new Set(["br", "table", "ul", "ol", "li", "pre", "td", "th"]);

/**
 * Tekst poddrzewa po zwinięciu białych znaków, bez pól formularzy; elementy blokowe rozdzielają
 * słowa spacją.
 */
function plainText(node: HtmlNode): string {
  const parts: string[] = [];
  const collect = (current: HtmlNode): void => {
    for (const child of current.children) {
      if (typeof child === "string") parts.push(child);
      else if (!IGNORED_TAGS.has(child.tag)) {
        const separated = BLOCK_TAGS.has(child.tag) || HEADINGS.has(child.tag) || SEPARATING.has(child.tag);
        parts.push(separated ? " " : "");
        collect(child);
        parts.push(separated ? " " : "");
      }
    }
  };
  collect(node);
  return parts.join("").replace(WS, " ").trim();
}

/** Tekst komórki: najwyżej `cellMax` znaków (dalej `…`), `|` jako `\|`. */
function cellMarkdown(cell: HtmlNode, limits: TableLimits): string {
  let text = plainText(cell);
  if (text.length > limits.cellMax) text = text.slice(0, limits.cellMax) + "…";
  return text.replace(/\|/g, "\\|");
}

function colspan(cell: HtmlNode, limits: TableLimits): number {
  const parsed = Number.parseInt((cell.attrs["colspan"] ?? "1").trim(), 10);
  return Number.isNaN(parsed) ? 1 : Math.min(limits.colspanMax, Math.max(1, parsed));
}

/**
 * Tabela HTML jako tabela markdown: nagłówek z `thead` albo pierwszego wiersza złożonego z `th`,
 * inaczej `col. 1 | col. 2 | …`; komórka z colspan jest powtarzana, tabele zagnieżdżone
 * spłaszczone do tekstu komórki, krótkie wiersze dopełniane. Pusty napis dla tabeli bez wierszy.
 */
function tableMarkdown(table: HtmlNode, limits: TableLimits): string {
  const rows: Array<[boolean, boolean, string[]]> = [];
  for (const row of tableRows(table)[0]) {
    const cells = row.children.filter((child): child is HtmlNode => typeof child !== "string" && (child.tag === "td" || child.tag === "th"));
    const texts = cells.flatMap((cell) => Array.from({ length: colspan(cell, limits) }, () => cellMarkdown(cell, limits)));
    if (texts.length > 0) rows.push([row.parent !== null && row.parent.tag === "thead", cells.every((cell) => cell.tag === "th"), texts]);
  }
  if (rows.length === 0) return "";
  const width = rows.reduce((best, [, , texts]) => Math.max(best, texts.length), 0);
  const theadIndex = rows.findIndex(([inHead]) => inHead);
  const head = theadIndex !== -1 ? theadIndex : rows[0]![1] ? 0 : undefined;
  const header = head === undefined ? Array.from({ length: width }, (_, index) => "kol. " + (index + 1)) : (rows[head]?.[2] ?? []);
  const body = rows.filter((_, index) => index !== head).map(([, , texts]) => texts);
  const pad = (texts: string[]): string[] => [...texts, ...Array.from({ length: width - texts.length }, () => "")];
  const line = (texts: string[]): string => "|" + pad(texts).map((value) => " " + value + " ").join("|") + "|";
  return [line(header), "|" + Array.from({ length: width }, () => "---").join("|") + "|", ...body.map(line)].join("\n");
}

/**
 * Tabele poddrzewa w kolejności dokumentu (bez zagnieżdżonych) z tekstem ostatniego nagłówka
 * przed każdą.
 */
function tablesWithHeadings(root: HtmlNode, limits: TableLimits): Array<[HtmlNode, string]> {
  const found: Array<[HtmlNode, string]> = [];
  let heading = "";
  const walk = (node: HtmlNode): void => {
    for (const child of node.children) {
      if (typeof child === "string") continue;
      if (HEADINGS.has(child.tag)) {
        heading = plainText(child).replace(HEADING_ANCHOR, "").trim();
        if (heading.length > limits.headingMax) heading = heading.slice(0, limits.headingMax - 1).trimEnd() + "…";
      } else if (child.tag === "table") found.push([child, heading]);
      else walk(child);
    }
  };
  walk(root);
  return found;
}

export { plainText, tableMarkdown, tablesWithHeadings };
export type { TableLimits };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
