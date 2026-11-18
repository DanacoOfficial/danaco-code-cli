// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł zamiany odpowiedzi HTTP na tekst wyniku `Fetch`. Odpowiada za wykrycie kodowania,
// klasyfikację typu treści, postacie headers/meta/raw/links/headings/tables/markdown/text,
// zarys dużej strony oraz walidację kombinacji pól.

import { MASK } from "./mask.ts";
import { parseHtml } from "./html.ts";
import type { HtmlDocument, ParseLimits } from "./html.ts";
import type { MainThresholds } from "./content.ts";
import { htmlBlocks, joinBlocks, safeJoin } from "./renderer.ts";
import type { Block } from "./renderer.ts";
import { compilePattern, dumpJson, jsonSelect, pickMatches, pickSection } from "./select.ts";
import type { SelectLimits } from "./select.ts";
import { selectMain } from "./content.ts";
import { tableMarkdown, tablesWithHeadings } from "./tables.ts";
import type { TableLimits } from "./tables.ts";
import { WebError } from "./url.ts";
import type { WebResponse } from "./http.ts";

// --- Postacie wyniku i opcje ---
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
  outlineFirst: boolean;
  outlineThreshold: number;
  charset: string;
  table: number;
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

/** Wynik renderowania: tekst, tytuł, rodzaj treści, kodowanie, liczba trafień i znacznik zarysu. */
interface Rendered {
  text: string;
  title: string;
  kind: string;
  charset: string;
  matches: number;
  outlined: boolean;
}

/** Buduje wynik renderowania z wartościami domyślnymi pól pominiętych. */
function rendered(text: string, extra: Partial<Rendered> = {}): Rendered {
  return { text, title: "", kind: "", charset: "", matches: 0, outlined: false, ...extra };
}

// --- Dekodowanie i klasyfikacja ---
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

/**
 * Zwraca (tekst, nazwa kodowania). Kolejność: pole `charset`, BOM, nagłówek Content-Type,
 * znacznik w
 * treści, UTF-8, cp1250; ostatecznie UTF-8 z zamiennikami.
 */
function decodeBody(body: Uint8Array, contentType: string, forced: string, sniffBytes: number): [string, string] {
  const candidates: string[] = [];
  if (forced) candidates.push(forced);
  if (body[0] === 0xef && body[1] === 0xbb && body[2] === 0xbf) candidates.push("utf-8");
  else if ((body[0] === 0xff && body[1] === 0xfe) || (body[0] === 0xfe && body[1] === 0xff)) candidates.push("utf-16");
  const header = /charset\s*=\s*["']?([A-Za-z0-9_.:-]+)/i.exec(contentType);
  if (header) candidates.push(header[1]!);
  const head = Buffer.from(body.subarray(0, sniffBytes)).toString("latin1");
  const found = META_CHARSET.exec(head);
  if (found) candidates.push(found[1] ?? found[2] ?? "");
  for (const name of candidates) {
    const result = tryDecode(body, name);
    if (result) return result;
  }
  return tryDecode(body, "utf-8") ?? tryDecode(body, "windows-1250") ?? [new TextDecoder("utf-8").decode(body), "utf-8"];
}

/** Rodzaj treści: html, json, xml, text albo binary (bez typu: po zawartości). */
function classify(contentType: string, body: Uint8Array, sniffBytes: number): string {
  const ctype = (contentType.split(";")[0] ?? "").trim().toLowerCase();
  if (ctype === "text/html" || ctype === "application/xhtml+xml") return "html";
  if (ctype === "application/json" || ctype.endsWith("+json") || ctype === "text/json" || ctype === "application/ld+json") return "json";
  if (ctype === "application/xml" || ctype === "text/xml" || (ctype.endsWith("+xml") && ctype !== "image/svg+xml")) return "xml";
  if (ctype.startsWith("text/") || ["application/javascript", "application/x-javascript", "application/yaml", "application/x-yaml", "application/toml", "application/x-ndjson"].includes(ctype)) return "text";
  if (!ctype) {
    const head = body.subarray(0, sniffBytes);
    if (head.includes(0)) return "binary";
    const start = Buffer.from(head).toString("latin1").trimStart().toLowerCase();
    return start.startsWith("<!doctype html") || start.startsWith("<html") ? "html" : "text";
  }
  return "binary";
}

// --- Nagłówki i metadane ---
/**
 * Postać `headers`: wiersz statusu i nagłówki małymi literami; wartość `set-cookie` jest
 * maskowana.
 */
function formatHeaders(resp: WebResponse): string {
  const lines = [("HTTP/" + resp.version + " " + resp.status + " " + resp.reason).trimEnd()];
  for (const [name, rawValue] of resp.rawHeaders) {
    const value = name.toLowerCase() === "set-cookie" ? (rawValue.split("=", 1)[0] ?? "") + "=" + MASK : rawValue;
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

/** Bloki z akapitów tekstu rozdzielonych pustym wierszem. */
function paragraphBlocks(text: string): Block[] {
  return text.replace(/\r\n/g, "\n").split(/\n\s*\n/).filter((part) => part.trim()).map((part) => ({ level: 0, text: part.replace(/^\n+|\n+$/g, "") }));
}

// --- Renderowanie według rodzaju treści ---
/**
 * Postać JSON: meta, raw, wycinek `json_path`, `find` na akapitach albo wierszach;
 * links/headings/tables są błędem.
 */
function renderJson(resp: WebResponse, options: RenderOptions, text: string, data: unknown, charset: string, limits: RenderLimits): Rendered {
  const fmt = options.resultFormat;
  if (fmt === "meta") return rendered(metaText(basicMeta(resp, charset)), { kind: "json", charset });
  if (fmt === "links" || fmt === "headings" || fmt === "tables") throw new WebError("invalid_argument", "Field result_format=" + fmt + " requires an HTML response.");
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
 * Postać `tables`: bloki `## Table n — nagłówek` i tabela markdown; `section` i `find` działają na
 * tych blokach.
 */
function renderTables(doc: HtmlDocument, options: RenderOptions, title: string, charset: string, limits: RenderLimits): Rendered {
  const root = selectMain(doc, options.mainOnly, limits.main);
  const tables = tablesWithHeadings(root, limits.tables).map(([node, heading]) => [heading, tableMarkdown(node, limits.tables)] as const).filter(([, markdown]) => markdown);
  if (options.table > tables.length) throw new WebError("not_found", "table " + options.table + "; the page has " + tables.length + " tables");
  if (tables.length === 0) return rendered("OK 0 tables", { title, kind: "html", charset });
  let blocks: Block[] = [];
  tables.forEach(([heading, markdown], index) => {
    const number = index + 1;
    if (!options.table || options.table === number) blocks.push({ level: 2, text: "Table " + number + (heading ? " — " + heading : "") }, { level: 0, text: markdown });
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
  if (title) lines.push("title: " + title);
  lines.push("chars: " + size);
  const heads = blocks.filter((block) => block.level);
  if (heads.length > 0) {
    lines.push("headings:");
    lines.push(...heads.slice(0, limits.outlineHeadingsMax).map((block) => "  ".repeat(block.level - 1) + block.text));
  }
  const first = blocks.find((block) => !block.level && block.text.length > limits.outlineFirstMinChars)?.text ?? "";
  if (first) lines.push("start: " + first.slice(0, limits.outlineStartChars));
  lines.push("hint: point to a heading in the section field or a pattern in the find field");
  return lines.join("\n");
}

/** Treść HTML jako markdown albo tekst z wyborem sekcji, fragmentów i zarysem dużej strony. */
function htmlContent(doc: HtmlDocument, base: string, options: RenderOptions, title: string, charset: string, limits: RenderLimits): Rendered {
  const markdown = options.resultFormat === "markdown";
  let [blocks] = htmlBlocks(doc, base, options.mainOnly, markdown, options.links, options.images, limits.main);
  let matches = 0;
  if (options.section) blocks = pickSection(blocks, options.section, limits.select);
  if (options.find) {
    [blocks, matches] = pickMatches(blocks, options.find, Math.max(0, options.findContext), limits.select);
    if (!matches) return rendered("0", { title, kind: "html", charset });
  }
  const out = joinBlocks(blocks, markdown);
  if (options.outlineFirst && options.outlineThreshold && !options.section && !options.find && out.length > options.outlineThreshold)
    return rendered(outline(blocks, title, out.length, limits), { title, kind: "html", charset, outlined: true });
  return rendered(out.trim() ? out : "0", { title, kind: "html", charset, matches });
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

/**
 * Odpowiedź tekstowa albo XML: meta, lista adresów, `find` na akapitach; headings/tables/section
 * są błędem.
 */
function renderPlain(resp: WebResponse, options: RenderOptions, text: string, kind: string, charset: string, limits: RenderLimits): Rendered {
  const fmt = options.resultFormat;
  if (fmt === "meta") return rendered(metaText(basicMeta(resp, charset)), { kind, charset });
  if (fmt === "links") {
    const urls = [...new Set(text.match(/https?:\/\/[^\s<>"')\]]+/g) ?? [])];
    return rendered(urls.length > 0 ? urls.join("\n") : "0", { kind, charset, matches: urls.length });
  }
  if (fmt === "headings") throw new WebError("invalid_argument", "Field result_format=headings requires an HTML response.");
  if (fmt === "tables") throw new WebError("invalid_argument", "Field result_format=tables requires an HTML response.");
  const body = text.replace(/\r\n/g, "\n").replace(/^\n+|\n+$/g, "");
  if (options.find) {
    const [blocks, hits] = pickMatches(paragraphBlocks(body), options.find, Math.max(0, options.findContext), limits.select);
    return rendered(hits ? joinBlocks(blocks, false) : "0", { kind, charset, matches: hits });
  }
  if (options.section) throw new WebError("invalid_argument", "Field section works for HTML responses.");
  return rendered(body.trim() ? body : "0", { kind, charset });
}

/**
 * Zamienia odpowiedź na tekst wyniku według `result_format` i opcji. Treść binarna dopuszcza tylko
 * `headers` i `meta`; `section`/`find` wymagają markdown, text albo tables; `json_path` wymaga
 * JSON.
 */
function renderResponse(resp: WebResponse, options: RenderOptions, limits: RenderLimits): Rendered {
  const fmt = options.resultFormat;
  if (!(RESULT_FORMATS as readonly string[]).includes(fmt)) throw new WebError("invalid_argument", "Field result_format accepts: " + RESULT_FORMATS.join(", ") + ".");
  if (fmt === "headers") return rendered(formatHeaders(resp), { kind: "headers" });
  const ctype = resp.headers["content-type"] ?? "";
  let kind = classify(ctype, resp.body, limits.classifySniffBytes);
  if (kind === "binary") {
    if (fmt === "meta") return rendered(metaText(basicMeta(resp)), { kind });
    throw new WebError("binary", "Content type " + ((ctype.split(";")[0] ?? "").trim() || "unknown") + " is not text.", 'The response is available for result_format="headers" or "meta"; download the file with a shell command.');
  }
  const [text, charset] = decodeBody(resp.body, ctype, options.charset, limits.charsetSniffBytes);
  if ((options.section || options.find) && fmt !== "markdown" && fmt !== "text" && fmt !== "tables") throw new WebError("invalid_argument", "Fields section and find work for result_format markdown or text.");
  if (options.jsonPath && kind !== "json") throw new WebError("invalid_argument", "Field json_path works only for JSON responses.");
  if (kind === "json") {
    try {
      const data: unknown = JSON.parse(text);
      return renderJson(resp, options, text, data, charset, limits);
    } catch (failure) {
      if (failure instanceof WebError) throw failure;
      kind = "text";
    }
  }
  if (kind === "html") return renderHtml(resp, options, text, charset, limits);
  return renderPlain(resp, options, text, kind, charset, limits);
}

export { RESULT_FORMATS, decodeBody, classify, formatHeaders, renderResponse, rendered };
export type { ResultFormat, RenderOptions, RenderLimits, Rendered };
