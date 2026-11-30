// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: web/renderer (program web narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł przekształca drzewo HTML w ciąg bloków tekstowych z zachowaniem
//   nagłówków, znaczników inline oraz bezpiecznych odnośników i udostępnia pomocnicze
//   operacje na wierszach tabel.
// Zależności: moduły `html` i `content` programu web.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { BLOCK_TAGS, HEADINGS, IGNORED_TAGS } from "./html.ts";
import type { HtmlDocument, HtmlNode } from "./html.ts";
import { findAll, selectMain } from "./content.ts";
import type { MainThresholds } from "./content.ts";

/**
 * Blok treści w postaci pośredniej: pole `level` zawiera poziom nagłówka (wartość zero
 * oznacza akapit, wartości od jednego do sześciu kolejne poziomy nagłówka), a pole `text`
 * zawiera tekst bloku.
 */
interface Block {
  level: number;
  text: string;
}

/** Zapis bloku: nagłówek z `#` w markdown, sam tekst w trybie tekstowym. */
function renderBlock(block: Block, markdown: boolean): string {
  return block.level && markdown ? "#".repeat(block.level) + " " + block.text : block.text;
}

/** Łączy bloki pustym wierszem. */
function joinBlocks(blocks: Block[], markdown: boolean): string {
  return blocks.map((block) => renderBlock(block, markdown)).join("\n\n");
}

const INLINE_MARKS: Record<string, string> = { strong: "**", b: "**", em: "*", i: "*", code: "`" };
/** Wyrażenie dopasowujące ciągi białych znaków. */
const WS = /\s+/g;
const UNSAFE_HREF = /^(javascript|data|vbscript|blob):/i;
const SAFE_SCHEME = /^(https?|mailto|tel):/i;
/** Wyrażenie dopasowujące końcowy znacznik odnośnika nagłówka (¶ albo #) wraz z otaczającymi białymi znakami. */
const HEADING_ANCHOR = /\s*[¶#]+\s*$/;

/**
 * Tryby renderowania bloku: pole `base` wskazuje adres bazowy do rozwijania odnośników
 * względnych, pole `markdown` włącza składnię markdown, a pola `links` oraz `images`
 * określają sposób przedstawienia odnośników i obrazów.
 */
interface RenderModes {
  base: string;
  markdown: boolean;
  links: string;
  images: string;
}

/**
 * Wiersze `tr` tabeli bez wchodzenia w tabele zagnieżdżone oraz znacznik tabeli zagnieżdżonej.
 */
function tableRows(table: HtmlNode): [HtmlNode[], boolean] {
  const rows: HtmlNode[] = [];
  let nested = false;
  for (const child of table.children) {
    if (typeof child === "string") continue;
    if (child.tag === "table") nested = true;
    else if (child.tag === "tr") rows.push(child);
    else {
      const [innerRows, innerNested] = tableRows(child);
      rows.push(...innerRows);
      nested = nested || innerNested;
    }
  }
  return [rows, nested];
}

/**
 * Zamienia drzewo HTML na listę bloków. Odnośniki, przypisy i ich numery są dzielone z
 * rendererami potomnymi (`sub`), aby lista przypisów była jedna dla całej strony; `noLinks` > 0
 * wyłącza zapis adresów (w nagłówkach).
 */
class Renderer {
  readonly modes: RenderModes;
  readonly blocks: Block[] = [];
  readonly links: Array<[string, string]>;
  readonly notes: string[];
  readonly noteNumbers: Map<string, number>;
  buf: string[] = [];
  noLinks = 0;

  /** Renderer z własnymi blokami; odnośniki i przypisy dzielone z `shared`, gdy podano. */
  constructor(modes: RenderModes, shared?: Renderer) {
    this.modes = modes;
    this.links = shared ? shared.links : [];
    this.notes = shared ? shared.notes : [];
    this.noteNumbers = shared ? shared.noteNumbers : new Map();
  }

  /** Renderer potomny dzielący odnośniki i przypisy z bieżącym. */
  sub(): Renderer {
    const child = new Renderer(this.modes, this);
    child.noLinks = this.noLinks;
    return child;
  }

  /** Dopisuje tekst do bufora ze zwiniętymi białymi znakami. */
  text(value: string): void {
    this.buf.push(value.replace(WS, " "));
  }

  /** Zamyka bieżący bufor jako blok; nagłówek traci kotwice `¶`/`#` z końca. */
  flush(level = 0): void {
    const raw = this.buf.join("");
    this.buf = [];
    const lines = raw.split("\n").map((line) => line.replace(/ {2,}/g, " ").trim());
    while (lines.length > 0 && !lines[0]) lines.shift();
    while (lines.length > 0 && !lines[lines.length - 1]) lines.pop();
    let text = lines.join("\n");
    if (level) text = lines.join(" ").replace(HEADING_ANCHOR, "").trim();
    if (text) this.blocks.push({ level, text });
  }

  /** Przechodzi dzieci węzła: tekst do bufora, elementy do `element`. */
  walk(node: HtmlNode): void {
    for (const child of node.children) {
      if (typeof child === "string") this.text(child);
      else this.element(child);
    }
  }

  /** Nagłówek jako osobny blok z poziomem; odnośniki w nagłówku bez adresów. */
  heading(el: HtmlNode): void {
    this.flush();
    this.noLinks++;
    this.walk(el);
    this.noLinks--;
    this.flush(Number(el.tag[1]));
  }

  /** Cytat: bloki potomne z prefiksem `> ` (markdown) albo wcięciem dwóch spacji (tekst). */
  quote(el: HtmlNode): void {
    const inner = this.sub();
    inner.walk(el);
    inner.flush();
    const quoted = inner.blocks.map((block) => renderBlock(block, this.modes.markdown)).join("\n\n");
    if (!quoted) return;
    const prefix = this.modes.markdown ? "> " : "  ";
    this.blocks.push({ level: 0, text: quoted.split("\n").map((line) => (line ? prefix + line : prefix.trimEnd())).join("\n") });
  }

  /**
   * Elementy blokowe (nagłówki, kod, listy, tabele, cytaty, kontenery); false dla
   * śródwierszowych.
   */
  blockElement(el: HtmlNode): boolean {
    const tag = el.tag;
    if (HEADINGS.has(tag)) this.heading(el);
    else if (tag === "br") this.buf.push("\n");
    else if (tag === "hr") this.flush();
    else if (BLOCK_TAGS.has(tag)) {
      this.flush();
      this.walk(el);
      this.flush();
    } else if (tag === "pre" || tag === "ul" || tag === "ol" || tag === "table" || tag === "blockquote") {
      this.flush();
      if (tag === "pre") this.pre(el);
      else if (tag === "table") this.table(el);
      else if (tag === "blockquote") this.quote(el);
      else this.listing(el);
    } else return false;
    return true;
  }

  /** Element: blokowy, odnośnik, obraz, znacznik śródwierszowy albo przejście w głąb. */
  element(el: HtmlNode): void {
    if (this.blockElement(el)) return;
    const tag = el.tag;
    const mark = INLINE_MARKS[tag];
    if (tag === "a") this.anchor(el);
    else if (tag === "img") this.image(el);
    else if (this.modes.markdown && mark !== undefined) this.wrap(el, mark);
    else if (!IGNORED_TAGS.has(tag)) this.walk(el);
  }

  /**
   * Otacza treść śródwierszową znacznikiem markdown; treść pusta albo wielowierszowa zostaje bez
   * zmian.
   */
  wrap(el: HtmlNode, mark: string): void {
    const index = this.buf.length;
    this.walk(el);
    const inner = this.buf.slice(index).join("");
    this.buf.length = index;
    const core = inner.trim();
    if (!core || core.includes("\n")) {
      this.buf.push(inner);
      return;
    }
    this.buf.push((inner.startsWith(" ") ? " " : "") + mark + core + mark + (inner.endsWith(" ") ? " " : ""));
  }

  /**
   * Adres bezwzględny odnośnika albo pusty napis dla kotwic, schematów skryptowych i adresów
   * spoza http/mailto/tel.
   */
  resolve(href: string): string {
    const trimmed = href.trim();
    if (!trimmed || trimmed.startsWith("#") || UNSAFE_HREF.test(trimmed)) return "";
    let joined: string;
    try {
      joined = this.modes.base ? new URL(trimmed, this.modes.base).href : trimmed;
    } catch {
      return "";
    }
    return SAFE_SCHEME.test(joined) ? joined : "";
  }

  /** Odnośnik według trybu `links`: inline, przypis numerowany albo sama etykieta. */
  anchor(el: HtmlNode): void {
    const index = this.buf.length;
    this.walk(el);
    const inner = this.buf.slice(index).join("");
    this.buf.length = index;
    let label = inner.replace(WS, " ").trim();
    const url = this.resolve(el.attrs["href"] ?? "");
    if (!label && url) label = (el.attrs["title"] || el.attrs["aria-label"] || "").trim();
    if (!url || !label) {
      this.buf.push(inner);
      return;
    }
    this.links.push([label, url]);
    if (this.modes.links === "none" || this.noLinks) this.buf.push(inner);
    else if (this.modes.links === "list") {
      let number = this.noteNumbers.get(url);
      if (number === undefined) {
        this.notes.push(url);
        number = this.notes.length;
        this.noteNumbers.set(url, number);
      }
      this.buf.push(label + "[" + number + "]");
    } else this.buf.push(this.modes.markdown ? "[" + label + "](" + url + ")" : label + " (" + url + ")");
  }

  /** Obraz jako `[obraz: alt]` w trybie `alt`; bez tekstu alternatywnego pomijany. */
  image(el: HtmlNode): void {
    const alt = (el.attrs["alt"] ?? "").replace(WS, " ").trim();
    if (this.modes.images === "alt" && alt) this.buf.push("[obraz: " + alt + "]");
  }

  /**
   * Blok kodu: w markdown z płotem i językiem z klasy `language-x`/`lang-x`, w tekście sam kod.
   */
  pre(el: HtmlNode): void {
    const parts: string[] = [];
    const collect = (node: HtmlNode): void => {
      for (const child of node.children) {
        if (typeof child === "string") parts.push(child);
        else if (child.tag === "br") parts.push("\n");
        else collect(child);
      }
    };
    collect(el);
    const code = parts.join("").replace(/^\n+|\n+$/g, "").trimEnd();
    if (!code.trim()) return;
    if (!this.modes.markdown) {
      this.blocks.push({ level: 0, text: code });
      return;
    }
    let language = "";
    for (const node of [el, ...el.children.filter((child): child is HtmlNode => typeof child !== "string")]) {
      const match = /(?:language|lang)-([A-Za-z0-9_+-]+)/.exec(node.attrs["class"] ?? "");
      if (match) {
        language = match[1]!;
        break;
      }
    }
    const fence = code.includes("```") ? "````" : "```";
    this.blocks.push({ level: 0, text: fence + language + "\n" + code + "\n" + fence });
  }

  /** Lista: `- ` albo `n. ` (od `start`), zagnieżdżone listy wcięte dwoma spacjami. */
  listing(el: HtmlNode): void {
    const ordered = el.tag === "ol";
    const parsedStart = Number.parseInt(el.attrs["start"] ?? "1", 10);
    let number = Number.isNaN(parsedStart) ? 1 : parsedStart;
    const items: string[] = [];
    for (const child of el.children) {
      if (typeof child === "string") continue;
      if (child.tag === "ul" || child.tag === "ol") {
        const inner = this.sub();
        inner.listing(child);
        items.push(inner.blocks.map((block) => block.text).join("\n").split("\n").map((line) => "  " + line).join("\n"));
        continue;
      }
      if (child.tag !== "li") continue;
      const inner = this.sub();
      inner.walk(child);
      inner.flush();
      const parts = inner.blocks.map((block) => renderBlock(block, this.modes.markdown));
      const marker = ordered ? number + ". " : "- ";
      number++;
      const lines = parts.length > 0 ? parts.join("\n").split("\n") : [""];
      const pad = " ".repeat(marker.length);
      items.push(marker + lines[0] + lines.slice(1).map((line) => "\n" + (line ? pad + line : "")).join(""));
    }
    if (items.length > 0) this.blocks.push({ level: 0, text: items.join("\n") });
  }

  /** Tekst komórki tabeli w jednym wierszu z `|` zapisanym jako `\|`. */
  cellText(cell: HtmlNode): string {
    const inner = this.sub();
    inner.walk(cell);
    inner.flush();
    return inner.blocks.map((block) => block.text.replace(/\n/g, " ")).join(" ").replace(/\|/g, "\\|");
  }

  /**
   * Tabela: siatka markdown albo tekstowa; zagnieżdżona lub jednokolumnowa jest spłaszczana do
   * bloków.
   */
  table(el: HtmlNode): void {
    const [rows, nested] = tableRows(el);
    const caption = el.children.find((child): child is HtmlNode => typeof child !== "string" && child.tag === "caption");
    if (caption) {
      this.walk(caption);
      this.flush();
    }
    const cells = rows.map((row) => row.children.filter((child): child is HtmlNode => typeof child !== "string" && (child.tag === "td" || child.tag === "th")));
    const width = cells.reduce((best, row) => Math.max(best, row.length), 0);
    if (nested || width <= 1) {
      for (const cell of cells.flat()) {
        this.walk(cell);
        this.flush();
      }
      return;
    }
    const grid = cells.map((row) => {
      const texts = row.map((cell) => this.cellText(cell));
      while (texts.length < width) texts.push("");
      return texts;
    });
    if (grid.length === 0) return;
    const lines = this.modes.markdown
      ? ["| " + grid[0]!.join(" | ") + " |", "| " + Array.from({ length: width }, () => "---").join(" | ") + " |", ...grid.slice(1).map((row) => "| " + row.join(" | ") + " |")]
      : grid.map((row) => row.join(" | "));
    this.blocks.push({ level: 0, text: lines.join("\n") });
  }

  /** Zamyka bufor i zwraca wszystkie bloki. */
  finish(): Block[] {
    this.flush();
    return this.blocks;
  }
}

/**
 * Zwraca (bloki, odnośniki) dokumentu; przy `mainOnly` tylko treść główna z nagłówkiem h1 dodanym
 * z zewnątrz, gdy blok go nie zawiera; w trybie `links=list` dokłada blok przypisów.
 */
function htmlBlocks(doc: HtmlDocument, base: string, mainOnly: boolean, markdown: boolean, links: string, images: string, thresholds: MainThresholds): [Block[], Array<[string, string]>] {
  const root = selectMain(doc, mainOnly, thresholds);
  const resolvedBase = doc.base ? safeJoin(base, doc.base) : base;
  const renderer = new Renderer({ base: resolvedBase, markdown, links, images });
  renderer.walk(root);
  let blocks = renderer.finish();
  const body = doc.body ?? doc.root;
  if (mainOnly && root !== body) {
    const inside = findAll(root, (node) => node.tag === "h1");
    if (inside.length === 0 && root.tag !== "h1") {
      const outside = findAll(body, (node) => node.tag === "h1");
      if (outside.length > 0) {
        const head = new Renderer({ base, markdown, links: "none", images });
        head.walk(outside[0]!);
        const title = head.finish();
        if (title.length > 0) blocks = [{ level: 1, text: title.map((block) => block.text).join(" ") }, ...blocks];
      }
    }
  }
  if (renderer.notes.length > 0 && links === "list") blocks.push({ level: 0, text: renderer.notes.map((url, index) => "[" + (index + 1) + "] " + url).join("\n") });
  return [blocks, renderer.links];
}

/** Łączy adres względny z bazowym; przy niepoprawnym adresie zwraca adres bazowy. */
function safeJoin(base: string, relative: string): string {
  try {
    return new URL(relative, base).href;
  } catch {
    return base;
  }
}

export { Renderer, renderBlock, joinBlocks, tableRows, htmlBlocks, safeJoin, WS, HEADING_ANCHOR };
export type { Block, RenderModes };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
