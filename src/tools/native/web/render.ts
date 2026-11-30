// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: web/render (program web narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł renderuje odpowiedź sieciową do żądanej postaci wynikowej
//   (markdown, tekst, treść surowa, nagłówki, odnośniki, śródtytuły, metadane oraz
//   tabele), dekoduje bajty treści według wykrytego kodowania i klasyfikuje rodzaj treści.
// Zależności: funkcja znacznika maskowania z sektora współdzielonego narzędzi natywnych
//   oraz moduły `html`, `content`, `renderer`, `select`, `rank`, `tables`, `http` i `url`
//   programu web.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { maskMarker } from "../core/index.ts";
import { parseHtml } from "./html.ts";
import type { HtmlDocument, ParseLimits } from "./html.ts";
import type { MainThresholds } from "./content.ts";
import { htmlBlocks, joinBlocks, safeJoin } from "./renderer.ts";
import type { Block } from "./renderer.ts";
import { compilePattern, dumpJson, jsonSelect, pickMatches, pickSection } from "./select.ts";
import { footnoteLinks, markdownBlocks, rankBlocks, sectionSizes } from "./rank.ts";
import type { SelectLimits } from "./select.ts";
import { selectMain } from "./content.ts";
import { tableMarkdown, tablesWithHeadings } from "./tables.ts";
import type { TableLimits } from "./tables.ts";
import { WebError } from "./url.ts";
import type { WebResponse } from "./http.ts";

/** Postacie wyniku `Fetch` w kolejności schematu. */
const RESULT_FORMATS = ["markdown", "text", "raw", "headers", "links", "headings", "meta", "tables"] as const;

/** Postać wyniku. */
type ResultFormat = (typeof RESULT_FORMATS)[number];

/** Opcje renderowania z pól wywołania `Fetch`; `table` 0 oznacza wszystkie tabele. */
interface RenderOptions {
  resultFormat: ResultFormat;
  mainOnly: boolean;
  links: string;
  images: string;
  section: string;
  find: string;
  findContext: number;
  jsonPath: string;
  linksFilter: string;
  sameHost: boolean;
  /** Próg znaków, powyżej którego wynikiem jest zarys; 0 wymusza zarys, `undefined` go wyłącza. */
  outlineAbove: number | undefined;
  query: string;
  queryLimit: number;
  charset: string;
  table: number;
  /** Liczba pierwszych akapitów zwracanych, gdy `query` nie trafia w żaden akapit; brak albo 0 daje wynik „0”. */
  queryFallback?: number;
}

/** Limity renderowania zebrane z ustawień podsystemu. */
interface RenderLimits {
  parse: ParseLimits;
  main: MainThresholds;
  select: SelectLimits;
  tables: TableLimits;
  charsetSniffBytes: number;
  classifySniffBytes: number;
  metaAlternatesShown: number;
  outlineHeadingsMax: number;
  outlineStartChars: number;
  outlineFirstMinChars: number;
}

/**
 * Wynik renderowania: tekst, tytuł, rodzaj treści, kodowanie, liczba trafień i znacznik zarysu.
 */
interface Rendered {
  text: string;
  title: string;
  kind: string;
  charset: string;
  matches: number;
  outlined: boolean;
  /** Pełna treść zastąpiona zarysem; pusta, gdy wynik nie jest zarysem. */
  full: string;
}

/**
 * Tworzy wynik renderowania z wartościami domyślnymi dla pól, których nie podano.
 *
 * @param text Treść wyniku.
 * @param extra Pola zastępujące wartości domyślne.
 * @returns Kompletny wynik renderowania.
 */
function rendered(text: string, extra: Partial<Rendered> = {}): Rendered {
  return { text, title: "", kind: "", charset: "", matches: 0, outlined: false, full: "", ...extra };
}

/** Znacznik kodowania w treści: `<meta charset>` albo deklaracja XML. */
const META_CHARSET = /<meta[^>]+charset\s*=\s*["']?\s*([A-Za-z0-9_.:-]+)|<\?xml[^>]+encoding\s*=\s*["']([A-Za-z0-9_.:-]+)/i;

/**
 * Próbuje zdekodować bajty podanym kodowaniem ściśle; `undefined`, gdy kodowanie jest nieznane
 * albo niepoprawne.
 */
function tryDecode(body: Uint8Array, name: string): [string, string] | undefined {
  try {
    const decoder = new TextDecoder(name as never, { fatal: true, ignoreBOM: false });
    return [decoder.decode(body), name.toLowerCase()];
  } catch {
    return undefined;
  }
}

/** Kodowanie wskazane znacznikiem BOM albo pusty napis. */
function markedCharset(body: Uint8Array): string {
  if (body[0] === 0xef && body[1] === 0xbb && body[2] === 0xbf) return "utf-8";
  if ((body[0] === 0xff && body[1] === 0xfe) || (body[0] === 0xfe && body[1] === 0xff)) return "utf-16";
  return "";
}

/** Kodowania do wypróbowania w kolejności: pole `charset`, BOM, nagłówek Content-Type, znacznik w treści. */
function charsetCandidates(body: Uint8Array, contentType: string, forced: string, sniffBytes: number): string[] {
  const header = /charset\s*=\s*["']?([A-Za-z0-9_.:-]+)/i.exec(contentType);
  const found = META_CHARSET.exec(Buffer.from(body.subarray(0, sniffBytes)).toString("latin1"));
  return [forced, markedCharset(body), header?.[1] ?? "", found?.[1] ?? found?.[2] ?? ""].filter((name) => name);
}

/**
 * Zwraca (tekst, nazwa kodowania). Kolejność: pole `charset`, BOM, nagłówek Content-Type,
 * znacznik w treści, UTF-8, cp1250; ostatecznie UTF-8 z zamiennikami.
 */
function decodeBody(body: Uint8Array, contentType: string, forced: string, sniffBytes: number): [string, string] {
  for (const name of charsetCandidates(body, contentType, forced, sniffBytes)) {
    const result = tryDecode(body, name);
    if (result) return result;
  }
  return tryDecode(body, "utf-8") ?? tryDecode(body, "windows-1250") ?? [new TextDecoder("utf-8").decode(body), "utf-8"];
}

const JSON_TYPES = new Set(["application/json", "text/json", "application/ld+json"]);
const TEXT_TYPES = new Set(["application/javascript", "application/x-javascript", "application/yaml", "application/x-yaml", "application/toml", "application/x-ndjson"]);

/** Rodzaj treści według typu z nagłówka Content-Type (małymi literami, bez parametrów). */
function kindOfType(ctype: string): string {
  if (ctype === "text/html" || ctype === "application/xhtml+xml") return "html";
  if (JSON_TYPES.has(ctype) || ctype.endsWith("+json")) return "json";
  if (ctype === "application/xml" || ctype === "text/xml" || (ctype.endsWith("+xml") && ctype !== "image/svg+xml")) return "xml";
  if (ctype.startsWith("text/") || TEXT_TYPES.has(ctype)) return "text";
  return "binary";
}

/** Rodzaj treści bez typu w nagłówku: bajt zerowy to binary, początek dokumentu HTML to html, inaczej text. */
function sniffKind(body: Uint8Array, sniffBytes: number): string {
  const head = body.subarray(0, sniffBytes);
  if (head.includes(0)) return "binary";
  const start = Buffer.from(head).toString("latin1").trimStart().toLowerCase();
  return start.startsWith("<!doctype html") || start.startsWith("<html") ? "html" : "text";
}

/** Rodzaj treści: html, json, xml, text albo binary (bez typu: po zawartości). */
function classify(contentType: string, body: Uint8Array, sniffBytes: number): string {
  const ctype = (contentType.split(";")[0] ?? "").trim().toLowerCase();
  return ctype ? kindOfType(ctype) : sniffKind(body, sniffBytes);
}

/**
 * Postać `headers`: wiersz statusu i nagłówki małymi literami; wartość `set-cookie` jest
 * maskowana.
 */
function formatHeaders(resp: WebResponse): string {
  const lines = [("HTTP/" + resp.version + " " + resp.status + " " + resp.reason).trimEnd()];
  for (const [name, rawValue] of resp.rawHeaders) {
    const value = name.toLowerCase() === "set-cookie" ? (rawValue.split("=", 1)[0] ?? "") + "=" + maskMarker("ciasteczko") : rawValue;
    lines.push(name.toLowerCase() + ": " + value);
  }
  return lines.join("\n");
}

/** Metadane odpowiedzi wspólne dla wszystkich rodzajów treści; puste pola są pomijane. */
function basicMeta(resp: WebResponse, charset = ""): Record<string, string> {
  const fields: Record<string, string> = {
    status: (resp.status + " " + resp.reason).trim(),
    content_type: resp.headers["content-type"] ?? "",
    length: resp.headers["content-length"] || (resp.body.length > 0 ? String(resp.body.length) : ""),
    modified: resp.headers["last-modified"] ?? "",
    etag: resp.headers["etag"] ?? "",
    charset,
  };
  if (resp.redirects.length > 0) fields["final"] = resp.url;
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value));
}

/** Tekst metadanych `klucz: wartość` wiersz po wierszu. */
function metaText(meta: Record<string, string>): string {
  return Object.entries(meta).map(([key, value]) => key + ": " + value).join("\n");
}

/**
 * Metadane HTML: nagłówki odpowiedzi oraz tytuł, język, adres kanoniczny, opis, autor i
 * alternatywy.
 */
function htmlMeta(resp: WebResponse, doc: HtmlDocument, title: string, charset: string, limits: RenderLimits): string {
  const base = resp.url;
  const meta = basicMeta(resp, charset);
  const extra: Record<string, string> = {
    title,
    lang: doc.lang,
    canonical: doc.canonical ? safeJoin(base, doc.canonical) : "",
    description: doc.meta["description"] || doc.meta["og:description"] || "",
    robots: doc.meta["robots"] ?? "",
    author: doc.meta["author"] ?? "",
    published: doc.meta["article:published_time"] ?? "",
    site: doc.meta["og:site_name"] ?? "",
    og_type: doc.meta["og:type"] ?? "",
    image: doc.meta["og:image"] ?? "",
  };
  for (const [key, value] of Object.entries(extra)) if (value) meta[key] = value;
  doc.alternates.slice(0, limits.metaAlternatesShown).forEach(([type, name, href], index) => {
    meta["alternate_" + (index + 1)] = ((name || type) + " " + safeJoin(base, href)).trim();
  });
  return metaText(meta);
}

/** Typ treści albo rozszerzenie ścieżki wskazujące dokument markdown. */
const MARKDOWN_SOURCE = /text\/(x-)?markdown|\.(md|markdown|mdx)$/i;

/** Bloki z akapitów tekstu rozdzielonych pustym wierszem. */
function paragraphBlocks(text: string): Block[] {
  return text.replace(/\r\n/g, "\n").split(/\n\s*\n/).filter((part) => part.trim()).map((part) => ({ level: 0, text: part.replace(/^\n+|\n+$/g, "") }));
}

/**
 * Postać JSON: meta, raw, wycinek `json_path`, `find` na akapitach albo wierszach;
 * links/headings/tables są błędem.
 */
function renderJson(resp: WebResponse, options: RenderOptions, text: string, data: unknown, charset: string, limits: RenderLimits): Rendered {
  const fmt = options.resultFormat;
  if (fmt === "meta") return rendered(metaText(basicMeta(resp, charset)), { kind: "json", charset });
  if (fmt === "links" || fmt === "headings" || fmt === "tables") throw new WebError("invalid_argument", "Pole result_format=" + fmt + " wymaga odpowiedzi HTML.");
  if (fmt === "raw" && !options.jsonPath) return rendered(text.replace(/\r\n/g, "\n"), { kind: "json", charset });
  const out = dumpJson(options.jsonPath ? jsonSelect(data, options.jsonPath) : data, limits.select.jsonPrettyMax);
  if (options.find) {
    const lines = out.includes("\n\n") ? paragraphBlocks(out) : out.split("\n").map((line) => ({ level: 0, text: line }));
    const [blocks, hits] = pickMatches(lines, options.find, options.findContext, limits.select);
    return rendered(hits ? joinBlocks(blocks, false) : "0", { kind: "json", charset, matches: hits });
  }
  return rendered(out, { kind: "json", charset });
}

/**
 * Wiersze `etykieta\tadres` odnośników strony bez powtórzeń, z filtrem `links_filter` i
 * `same_host`.
 */
function htmlLinks(doc: HtmlDocument, base: string, options: RenderOptions, limits: RenderLimits): string[] {
  const [, links] = htmlBlocks(doc, base, false, false, "none", "drop", limits.main);
  const host = hostOf(base);
  const regex = options.linksFilter ? compilePattern(options.linksFilter, limits.select) : undefined;
  const seen = new Set<string>();
  const rows: string[] = [];
  for (const [label, url] of links) {
    if (seen.has(url) || (regex && !(regex.test(url) || regex.test(label)))) continue;
    if (options.sameHost && hostOf(url) !== host) continue;
    seen.add(url);
    rows.push(label + "\t" + url);
  }
  return rows;
}

/** Host adresu albo pusty napis dla adresu niepoprawnego. */
function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

/**
 * Postać `tables`: bloki `## Table n — nagłówek` i tabela markdown; `section` i `find` działają
 * na tych blokach.
 */
function renderTables(doc: HtmlDocument, options: RenderOptions, title: string, charset: string, limits: RenderLimits): Rendered {
  const root = selectMain(doc, options.mainOnly, limits.main);
  const tables = tablesWithHeadings(root, limits.tables).map(([node, heading]) => [heading, tableMarkdown(node, limits.tables)] as const).filter(([, markdown]) => markdown);
  if (options.table > tables.length) throw new WebError("not_found", "Brak tabeli " + options.table + "; liczba tabel strony: " + tables.length + ".");
  if (tables.length === 0) return rendered("0", { title, kind: "html", charset });
  let blocks: Block[] = [];
  tables.forEach(([heading, markdown], index) => {
    const number = index + 1;
    if (!options.table || options.table === number) blocks.push({ level: 2, text: "Tabela " + number + (heading ? " — " + heading : "") }, { level: 0, text: markdown });
  });
  let matches = 0;
  if (options.section) blocks = pickSection(blocks, options.section, limits.select);
  if (options.find) {
    [blocks, matches] = pickMatches(blocks, options.find, Math.max(0, options.findContext), limits.select);
    if (!matches) return rendered("0", { title, kind: "html", charset });
  }
  return rendered(joinBlocks(blocks, true), { title, kind: "html", charset, matches });
}

/**
 * Zarys strony: tytuł, liczba znaków, nagłówki z wcięciem poziomu, początek treści i podpowiedź.
 */
function outline(blocks: Block[], title: string, size: number, limits: RenderLimits): string {
  const lines: string[] = [];
  if (title) lines.push("tytuł: " + title);
  lines.push("zn.: " + size);
  const heads = sectionSizes(blocks);
  if (heads.length > 0) {
    lines.push("sekcje (zn.):");
    lines.push(...heads.slice(0, limits.outlineHeadingsMax).map(([block, chars]) => "  ".repeat(block.level - 1) + block.text + " " + chars));
    if (heads.length > limits.outlineHeadingsMax) lines.push("… +" + (heads.length - limits.outlineHeadingsMax));
  }
  const first = blocks.find((block) => !block.level && block.text.length > limits.outlineFirstMinChars)?.text ?? "";
  if (first) lines.push("początek: " + first.slice(0, limits.outlineStartChars));
  return lines.join("\n");
}

/** Czy wywołanie wybiera część treści polem section, find albo query. */
function selects(options: RenderOptions): boolean {
  return Boolean(options.section || options.find || options.query);
}

/** Pierwsze akapity dokumentu (bez nagłówków) w liczbie `count`. */
function leadingBlocks(source: Block[], count: number): Block[] {
  return count > 0 ? source.filter((block) => !block.level && block.text.trim()).slice(0, count) : [];
}

/**
 * Bloki wybrane polami section, find i query oraz liczba trafień; `undefined`, gdy find albo query
 * nic nie znalazły. Zapytanie bez trafień przy `queryFallback` daje początek dokumentu.
 */
function chooseBlocks(source: Block[], options: RenderOptions, limits: RenderLimits): [Block[], number] | undefined {
  let blocks = source;
  let matches = 0;
  if (options.section) blocks = pickSection(blocks, options.section, limits.select);
  if (options.find) [blocks, matches] = pickMatches(blocks, options.find, Math.max(0, options.findContext), limits.select);
  if (options.query && (!options.find || matches > 0)) [blocks, matches] = rankBlocks(blocks, options.query, options.queryLimit);
  if (!(options.find || options.query) || matches > 0) return [blocks, matches];
  const fallback = options.find ? [] : leadingBlocks(source, options.queryFallback ?? 0);
  return fallback.length > 0 ? [fallback, 0] : undefined;
}

/** Czy treść o podanej długości wraca jako zarys: próg 0 zawsze, inaczej ponad próg i z nagłówkami. */
function outlineWanted(blocks: Block[], length: number, above: number | undefined): boolean {
  return above !== undefined && length > above && (above === 0 || blocks.some((block) => block.level > 0));
}

/**
 * Wybór treści z bloków: sekcja, wzorzec `find`, ranking `query`, a bez wyboru zarys, gdy treść
 * przekracza próg. Odnośniki akapitów wybranych zapytaniem stają się przypisami numerowanymi.
 */
function selectContent(source: Block[], options: RenderOptions, markdown: boolean, extra: Partial<Rendered>, limits: RenderLimits): Rendered {
  const chosen = chooseBlocks(source, options, limits);
  if (!chosen) return rendered("0", extra);
  const [blocks, matches] = chosen;
  let out = joinBlocks(blocks, markdown);
  if (options.query && markdown && options.links === "inline") out = footnoteLinks(out);
  if (!selects(options) && outlineWanted(blocks, out.length, options.outlineAbove))
    return rendered(outline(blocks, extra.title ?? "", out.length, limits), { ...extra, outlined: true, full: out });
  return rendered(out.trim() ? out : "0", { ...extra, matches });
}

/** Treść HTML jako markdown albo tekst z wyborem sekcji, fragmentów i zarysem dużej strony. */
function htmlContent(doc: HtmlDocument, base: string, options: RenderOptions, title: string, charset: string, limits: RenderLimits): Rendered {
  const markdown = options.resultFormat === "markdown";
  const [blocks] = htmlBlocks(doc, base, options.mainOnly, markdown, options.links, options.images, limits.main);
  return selectContent(blocks, options, markdown, { title, kind: "html", charset }, limits);
}

/** Odpowiedź HTML według postaci: raw, meta, links, headings, tables albo treść. */
function renderHtml(resp: WebResponse, options: RenderOptions, text: string, charset: string, limits: RenderLimits): Rendered {
  const fmt = options.resultFormat;
  const doc = parseHtml(text, limits.parse);
  const title = doc.title || doc.meta["og:title"] || "";
  const base = resp.url;
  if (fmt === "raw") return rendered(text.replace(/\r\n/g, "\n"), { title, kind: "html", charset });
  if (fmt === "meta") return rendered(htmlMeta(resp, doc, title, charset, limits), { title, kind: "html", charset });
  if (fmt === "links") {
    const rows = htmlLinks(doc, base, options, limits);
    return rendered(rows.length > 0 ? rows.join("\n") : "0", { title, kind: "html", charset, matches: rows.length });
  }
  if (fmt === "headings") {
    const [blocks] = htmlBlocks(doc, base, false, false, "none", "drop", limits.main);
    const rows = blocks.filter((block) => block.level).map((block) => block.level + "\t" + block.text);
    return rendered(rows.length > 0 ? rows.join("\n") : "0", { title, kind: "html", charset, matches: rows.length });
  }
  if (fmt === "tables") return renderTables(doc, options, title, charset, limits);
  return htmlContent(doc, base, options, title, charset, limits);
}

function plainLinks(text: string, extra: Partial<Rendered>): Rendered {
  const urls = [...new Set(text.match(/https?:\/\/[^\s<>"')\]]+/g) ?? [])];
  return rendered(urls.length > 0 ? urls.join("\n") : "0", { ...extra, matches: urls.length });
}

/**
 * Odpowiedź tekstowa albo XML: meta, lista adresów, `find` na akapitach; headings/tables/section
 * są błędem.
 */
function renderPlain(resp: WebResponse, options: RenderOptions, text: string, kind: string, charset: string, limits: RenderLimits): Rendered {
  const fmt = options.resultFormat;
  if (fmt === "meta") return rendered(metaText(basicMeta(resp, charset)), { kind, charset });
  if (fmt === "links") return plainLinks(text, { kind, charset });
  if (fmt === "headings" || fmt === "tables") throw new WebError("invalid_argument", "Pole result_format=" + fmt + " wymaga odpowiedzi HTML.");
  const body = text.replace(/\r\n/g, "\n").replace(/^\n+|\n+$/g, "");
  const whole = rendered(body.trim() ? body : "0", { kind, charset });
  const structured = MARKDOWN_SOURCE.test((resp.headers["content-type"] ?? "") + " " + resp.url.split("?")[0]);
  if (options.section && !structured) throw new WebError("invalid_argument", "Pole section działa dla odpowiedzi HTML i markdown.");
  if (fmt === "raw") return whole;
  const result = selectContent(structured ? markdownBlocks(body) : paragraphBlocks(body), options, true, { kind, charset }, limits);
  return result.outlined || selects(options) ? result : whole;
}

/** Odpowiedź binarna: tylko metadane; pozostałe postaci są błędem binary. */
function renderBinary(resp: WebResponse, fmt: ResultFormat, ctype: string): Rendered {
  if (fmt === "meta") return rendered(metaText(basicMeta(resp)), { kind: "binary" });
  throw new WebError("binary", "Typ treści " + ((ctype.split(";")[0] ?? "").trim() || "nieznany") + " nie jest tekstem.", 'Odpowiedź jest dostępna dla result_format="headers" albo "meta"; plik pobiera polecenie Bash.');
}

/** Pola wyboru treści niezgodne z postacią wyniku albo rodzajem treści są błędem. */
function checkSelectors(options: RenderOptions, kind: string): void {
  const fmt = options.resultFormat;
  if (selects(options) && fmt !== "markdown" && fmt !== "text" && fmt !== "tables") throw new WebError("invalid_argument", "Pola section, find i query działają dla result_format markdown, text albo tables.");
  if (options.section && kind === "json") throw new WebError("invalid_argument", "Pole section działa dla odpowiedzi HTML i markdown; fragment odpowiedzi JSON wybiera pole json_path.");
  if (options.jsonPath && kind !== "json") throw new WebError("invalid_argument", "Pole json_path działa tylko dla odpowiedzi JSON.");
}

/** Dane JSON w opakowaniu albo `undefined`, gdy treść nie jest poprawnym JSON. */
function parseJson(text: string): { data: unknown } | undefined {
  try {
    return { data: JSON.parse(text) as unknown };
  } catch {
    return undefined;
  }
}

/**
 * Zamienia odpowiedź na tekst wyniku według `result_format` i opcji. Treść binarna dopuszcza
 * tylko `headers` i `meta`; `section`/`find` wymagają markdown, text albo tables; `json_path`
 * wymaga JSON.
 */
function renderResponse(resp: WebResponse, options: RenderOptions, limits: RenderLimits): Rendered {
  const fmt = options.resultFormat;
  if (!(RESULT_FORMATS as readonly string[]).includes(fmt)) throw new WebError("invalid_argument", "Pole result_format przyjmuje: " + RESULT_FORMATS.join(", ") + ".");
  if (fmt === "headers") return rendered(formatHeaders(resp), { kind: "headers" });
  const ctype = resp.headers["content-type"] ?? "";
  const kind = classify(ctype, resp.body, limits.classifySniffBytes);
  if (kind === "binary") return renderBinary(resp, fmt, ctype);
  const [text, charset] = decodeBody(resp.body, ctype, options.charset, limits.charsetSniffBytes);
  checkSelectors(options, kind);
  if (kind === "html") return renderHtml(resp, options, text, charset, limits);
  const parsed = kind === "json" ? parseJson(text) : undefined;
  if (parsed) return renderJson(resp, options, text, parsed.data, charset, limits);
  return renderPlain(resp, options, text, kind === "json" ? "text" : kind, charset, limits);
}

export { RESULT_FORMATS, decodeBody, classify, formatHeaders, renderResponse, rendered };
export type { ResultFormat, RenderOptions, RenderLimits, Rendered };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
