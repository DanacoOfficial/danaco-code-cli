// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy renderowania odpowiedzi podsystemu web. Sprawdzają postacie wyniku, wybór treści głównej,
// sekcje, wyszukiwanie we fragmencie, JSON, kodowanie znaków i stronicowanie.

import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { decodeEntities, parseHtml, tokenize } from "../../../src/tools/web/html.ts";
import { fetchUrl } from "../../../src/tools/web/http.ts";
import type { WebResponse } from "../../../src/tools/web/http.ts";
import { decodeBody, renderResponse } from "../../../src/tools/web/render.ts";
import type { RenderOptions } from "../../../src/tools/web/render.ts";
import { jsonSelect, paginate } from "../../../src/tools/web/select.ts";
import { renderLimits } from "../../../src/tools/web/runtime.ts";
import { readWebSettings } from "../../../src/tools/web/config.ts";
import { WebError } from "../../../src/tools/web/url.ts";
import { TestEnv, TestServer } from "./helpers.ts";

/** Lokalny serwer HTTP wspólny dla testów pliku. */
const server = new TestServer();
/** Środowisko i katalog tymczasowy bieżącego testu. */
let env: TestEnv;

beforeAll(async () => {
  await server.start();
});
afterAll(async () => {
  await server.stop();
});
beforeEach(() => {
  env = new TestEnv();
});
afterEach(() => env.cleanup());

/** Limity renderowania z ustawień środowiska testu. */
const limits = () => renderLimits(readWebSettings(env.env));

/** Opcje renderowania z wartościami domyślnymi i podanymi nadpisaniami. */
function options(partial: Partial<RenderOptions> = {}): RenderOptions {
  return { resultFormat: "markdown", mainOnly: true, links: "inline", images: "alt", section: "", find: "", findContext: 1, jsonPath: "", linksFilter: "", sameHost: false, outlineFirst: false, outlineThreshold: 0, charset: "", table: 0, ...partial };
}

/** Pobiera ścieżkę serwera testowego i renderuje odpowiedź. */
async function render(path: string, partial: Partial<RenderOptions> = {}) {
  const resp = await fetchUrl(server.base + path, { cfg: env.cfg() });
  return renderResponse(resp, options(partial), limits());
}

/** Odpowiedź zbudowana w pamięci z podanej treści i typu. */
function response(body: string, contentType = "text/html", url = "http://x/"): WebResponse {
  return { status: 200, reason: "OK", url, headers: { "content-type": contentType }, rawHeaders: [], body: new Uint8Array(Buffer.from(body)), truncated: false, redirects: [], cache: "miss", elapsedMs: 0, version: "1.1" };
}

/** Zwraca błąd transportu zgłoszony przez akcję; brak błędu kończy test niepowodzeniem. */
function thrown(action: () => unknown): WebError {
  try {
    action();
  } catch (failure) {
    if (failure instanceof WebError) return failure;
    throw failure;
  }
  throw new Error("expected a WebError");
}

test("markdown rendering keeps headings, emphasis, links, nested lists, fenced code, tables and image alt while dropping boilerplate and scripts", async () => {
  const text = (await render("/article")).text;
  for (const expected of ["# Główny tytuł", "## Sekcja A", "### Podsekcja B1", "**pogrubieniem**", "*kursywą*", `[odnośnikiem](${server.base}/podstrona#czesc)`, "- Pierwszy", "- Drugi\n  - Zagnieżdżony", '```python\nprint("x")\n    wcięcie\n```', "| Nazwa | Wartość |", "| --- | --- |", "| a | 1 |", "[image: Rysunek]"]) expect(text).toContain(expected);
  for (const absent of ["Start", "O nas", "Stopka", "var hidden", "track()", "color: red", "Tytuł strony"]) expect(text).not.toContain(absent);
});

test("main_only=false returns the whole page including navigation and footer but still without scripts", async () => {
  const text = (await render("/article", { mainOnly: false })).text;
  expect(text).toContain("Stopka firmy");
  expect(text).toContain("Start");
  expect(text).not.toContain("var hidden");
});

test("text format has no markdown markup and renders links and tables as plain text", async () => {
  const text = (await render("/article", { resultFormat: "text" })).text;
  expect(text).not.toContain("**");
  expect(text.split("\n").some((line) => line.startsWith("#"))).toBe(false);
  expect(text).toContain(`odnośnikiem (${server.base}/podstrona#czesc)`);
  expect(text).toContain("Nazwa | Wartość");
});

test("links=none drops addresses and links=list numbers them with a footnote block at the end", async () => {
  const none = (await render("/article", { links: "none" })).text;
  expect(none).toContain("odnośnikiem");
  expect(none).not.toContain("/podstrona");
  const listed = (await render("/article", { links: "list" })).text;
  expect(listed).toContain("odnośnikiem[1]");
  expect(listed.trimEnd().endsWith(`[1] ${server.base}/podstrona#czesc`)).toBe(true);
});

test("images=drop omits images and an empty alt never produces an empty image marker", async () => {
  expect((await render("/article", { images: "drop" })).text).not.toContain("Rysunek");
  expect((await render("/article")).text).not.toContain("[image: ]");
});

test("the dominant block heuristic selects the content of a page without semantic tags", async () => {
  const text = (await render("/nomain")).text;
  expect(text).toContain("# Artykuł");
  expect(text).toContain("Trzeci długi akapit");
  for (const absent of ["Menu A", "Boczny odnośnik", "Reklama boczna", "Stopka odnośnik"]) expect(text).not.toContain(absent);
});

test("section selects a heading case-insensitively up to the next heading of the same level and reports no_match with available headings", async () => {
  const text = (await render("/article", { section: "sekcja b" })).text;
  expect(text.startsWith("## Sekcja B")).toBe(true);
  expect(text).toContain("### Podsekcja B1");
  expect(text).not.toContain("Sekcja A");
  expect(text).not.toContain("Treść sekcji A");
  expect((await render("/article", { section: "Sekcja A" })).text).not.toContain("Sekcja B");
  const resp = await fetchUrl(server.base + "/article", { cfg: env.cfg() });
  const error = thrown(() => renderResponse(resp, options({ section: "Nie ma takiej" }), limits()));
  expect(error.code).toBe("no_match");
  expect(error.hint).toContain("Sekcja A");
  const noHeadings = thrown(() => renderResponse(response("<p>tylko akapit</p>"), options({ section: "x", mainOnly: false }), limits()));
  expect(noHeadings.hint).toBe("The page has no headings.");
});

test("find returns matching blocks with context, counts matches and yields 0 without a hit", async () => {
  const result = await render("/article", { find: "ZEBRA", findContext: 0 });
  expect(result.matches).toBe(1);
  expect(result.text).toContain("słowo kluczowe zebra");
  expect(result.text).not.toContain("Sekcja B");
  const wide = (await render("/article", { find: "ZEBRA", findContext: 1 })).text;
  expect(wide).toContain("## Sekcja A");
  expect((await render("/article", { find: "nieistniejące" })).text).toBe("0");
  const gaps = renderResponse(response("<p>a zebra</p><p>b</p><p>c</p><p>d zebra</p>"), options({ find: "zebra", findContext: 0, mainOnly: false }), limits());
  expect(gaps.text).toBe("a zebra\n\n…\n\nd zebra");
});

test("find rejects nested quantifiers, overlong and invalid patterns with invalid_argument", async () => {
  const resp = await fetchUrl(server.base + "/article", { cfg: env.cfg() });
  for (const pattern of ["(a+)+$", "(.*)*x", "x".repeat(301), "(unclosed"]) expect(thrown(() => renderResponse(resp, options({ find: pattern }), limits())).code, pattern).toBe("invalid_argument");
});

test("outline_first returns an outline with english keys above the threshold and the content below it", async () => {
  const result = await render("/long", { outlineFirst: true, outlineThreshold: 1000 });
  expect(result.outlined).toBe(true);
  for (const key of ["chars:", "hint:"]) expect(result.text).toContain(key);
  expect(result.text).not.toContain("start: ");
  expect((await render("/article", { outlineFirst: true, outlineThreshold: 100000 })).outlined).toBe(false);
  const headed = await render("/article", { outlineFirst: true, outlineThreshold: 10 });
  expect(headed.text).toContain("title: Tytuł strony");
  expect(headed.text).toContain("start: Pierwszy akapit");
  expect(headed.text).toContain("headings:\nGłówny tytuł\n  Sekcja A");
});

test("headings and links formats list headings with levels and links with labels, honoring links_filter", async () => {
  const headings = (await render("/article", { resultFormat: "headings" })).text;
  expect(headings.split("\n")).toEqual(["1\tGłówny tytuł", "2\tSekcja A", "2\tSekcja B", "3\tPodsekcja B1"]);
  const links = (await render("/article", { resultFormat: "links" })).text.split("\n");
  expect(links).toContain(`Start\t${server.base}/`);
  expect(links).toContain(`odnośnikiem\t${server.base}/podstrona#czesc`);
  expect((await render("/article", { resultFormat: "links", linksFilter: "podstrona" })).text).toBe(`odnośnikiem\t${server.base}/podstrona#czesc`);
  expect((await render("/article", { resultFormat: "links", linksFilter: "brak" })).text).toBe("0");
  expect((await render("/article", { resultFormat: "links" })).matches).toBeGreaterThan(0);
});

test("meta format uses english keys, includes canonical, site and all alternates", async () => {
  const meta = (await render("/article", { resultFormat: "meta" })).text;
  for (const expected of ["title: Tytuł strony", "description: Opis strony", "lang: pl", `canonical: ${server.base}/kanon`, "site: Serwis", "status: 200 OK", "charset: utf-8", "content_type: text/html; charset=utf-8", `alternate_1: Kanał ${server.base}/rss.xml`, `alternate_2: application/atom+xml ${server.base}/atom.xml`]) expect(meta).toContain(expected);
  const redirected = await fetchUrl(server.base + "/redirect", { cfg: env.cfg() });
  expect(renderResponse(redirected, options({ resultFormat: "meta" }), limits()).text).toContain("final: " + server.base + "/article");
});

test("same_host keeps only links on the base host", () => {
  const html = '<html><body><a href="http://other.test/x">Obcy</a><a href="/lokalny">Lokalny</a></body></html>';
  const result = renderResponse(response(html, "text/html", server.base + "/"), options({ resultFormat: "links", sameHost: true }), limits());
  expect(result.text).toBe(`Lokalny\t${server.base}/lokalny`);
});

test("raw returns the document verbatim and headers masks set-cookie values", async () => {
  const raw = (await render("/article", { resultFormat: "raw" })).text;
  expect(raw.startsWith("<!DOCTYPE html>")).toBe(true);
  const headers = (await render("/cookie", { resultFormat: "headers" })).text;
  expect(headers.startsWith("HTTP/1.1 200 OK")).toBe(true);
  expect(headers).toContain("set-cookie: session=[MASKED]");
  expect(headers).not.toContain("abcdef123456");
});

test("binary content is rejected with the binary error except for the meta format", async () => {
  const resp = await fetchUrl(server.base + "/png", { cfg: env.cfg() });
  const error = thrown(() => renderResponse(resp, options(), limits()));
  expect(error.code).toBe("binary");
  expect(error.message).toBe("Content type image/png is not text.");
  expect((await render("/png", { resultFormat: "meta" })).text).toContain("image/png");
  expect(thrown(() => renderResponse(response("\u0000abc", ""), options(), limits())).code).toBe("binary");
});

test("charset detection honors meta tags, falls back to cp1250 and respects a forced charset", async () => {
  expect((await render("/latin2", { resultFormat: "text" })).text).toContain("zażółć gęślą jaźń");
  expect(decodeBody(new Uint8Array(Buffer.from([0x7a, 0x61, 0xbf, 0xf3, 0xb3, 0xe6])), "", "", 4096)[1]).toBe("windows-1250");
  expect(decodeBody(new Uint8Array(Buffer.from("zażółć")), "", "", 4096)[1]).toBe("utf-8");
  expect(decodeBody(new Uint8Array(Buffer.from("zażółć")), "", "iso-8859-2", 4096)[1]).toBe("iso-8859-2");
  expect(decodeBody(new Uint8Array([0xef, 0xbb, 0xbf, 0x61]), "", "", 4096)).toEqual(["a", "utf-8"]);
  expect(decodeBody(new Uint8Array(Buffer.from("x")), "text/plain; charset=iso-8859-1", "", 4096)[1]).toBe("iso-8859-1");
  expect(decodeBody(new Uint8Array([0xff, 0xfe, 0x41, 0x00, 0x42, 0x00]), "", "", 4096)).toEqual(["AB", "utf-16le"]);
  expect(decodeBody(new Uint8Array([0xfe, 0xff, 0x00, 0x41, 0x00, 0x42]), "", "", 4096)).toEqual(["AB", "utf-16be"]);
});

test("option combinations are validated: section with raw, json_path on html, invalid links_filter", async () => {
  const resp = await fetchUrl(server.base + "/article", { cfg: env.cfg() });
  expect(thrown(() => renderResponse(resp, options({ resultFormat: "raw", section: "x" }), limits())).code).toBe("invalid_argument");
  expect(thrown(() => renderResponse(resp, options({ jsonPath: "a" }), limits())).code).toBe("invalid_argument");
  expect(thrown(() => renderResponse(resp, options({ resultFormat: "links", linksFilter: "[" }), limits())).code).toBe("invalid_argument");
  expect(thrown(() => renderResponse(resp, options({ resultFormat: "nope" as never }), limits())).code).toBe("invalid_argument");
});

test("malformed and deeply nested HTML renders without failing and an empty page yields 0", () => {
  const broken = "<div><p>akapit <b>pogrubiony <i>kursywa</div></p></b>tekst<ul><li>a<li>b<table><td>c<td>d</table>" + "<div>".repeat(500) + "głęboko";
  const text = renderResponse(response(broken), options({ mainOnly: false }), limits()).text;
  for (const fragment of ["akapit", "tekst", "- a", "- b", "głęboko"]) expect(text).toContain(fragment);
  expect(renderResponse(response("<html><body></body></html>"), options(), limits()).text).toBe("0");
});

test("entity decoding resolves known names and leaves names inherited from the object prototype unchanged", () => {
  expect(decodeEntities("a &amp; b &#65; &#x42;")).toBe("a & b A B");
  for (const name of ["constructor", "toString", "hasOwnProperty", "__proto__"]) expect(decodeEntities(`&${name};`)).toBe(`&${name};`);
  expect(decodeEntities("&nieznana; &amp")).toBe("&nieznana; &");
});

test("attribute and meta names equal to object prototype members are kept, the first occurrence winning", () => {
  const seen: Record<string, string>[] = [];
  tokenize('<a constructor="v" constructor="w">', { start: (_tag, attrs) => seen.push(attrs), end: () => undefined, text: () => undefined });
  expect(seen[0]?.["constructor"]).toBe("v");
  const doc = parseHtml('<html><head><meta name="constructor" content="x"><meta name="constructor" content="y"></head><body></body></html>', { maxDepth: 100, maxNodes: 1000, alternatesMax: 10, closeLookback: 10 });
  expect(Object.hasOwn(doc.meta, "constructor")).toBe(true);
  expect(doc.meta["constructor"]).toBe("x");
});

test("hidden elements are dropped while blockquotes, ordered lists, base href and unsafe links are rendered correctly", () => {
  const html = '<html><head><base href="http://b.test/dir/"></head><body><p hidden>ukryte</p><p style="display:none">też</p><blockquote><p>cytat</p></blockquote><ol start="3"><li>trzy</li><li>cztery</li></ol><a href="rel">R</a> <a href="javascript:x()">J</a> <a href="#k">K</a> <a href="/t" title="Tytułowy"></a></body></html>';
  const text = renderResponse(response(html), options({ mainOnly: false }), limits()).text;
  expect(text).not.toContain("ukryte");
  expect(text).not.toContain("też");
  expect(text).toContain("> cytat");
  expect(text).toContain("3. trzy\n4. cztery");
  expect(text).toContain("[R](http://b.test/dir/rel)");
  expect(text).toContain("J");
  expect(text).not.toContain("javascript");
  expect(text).toContain("[Tytułowy](http://b.test/t)");
  const plain = renderResponse(response(html), options({ mainOnly: false, resultFormat: "text" }), limits()).text;
  expect(plain).toContain("  cytat");
});

test("json responses are pretty printed by default, verbatim with raw and sliced with json_path", async () => {
  const raw = (await render("/json", { resultFormat: "raw" })).text;
  expect(JSON.parse(raw)["total"]).toBe(2);
  expect(JSON.parse((await render("/json")).text)).toEqual({ items: [{ id: 1, name: "a" }, { id: 2, name: "b" }], total: 2 });
  expect((await render("/json")).text).toContain("\n");
  expect((await render("/json", { jsonPath: "items[1].name" })).text).toBe("b");
  expect((await render("/json", { jsonPath: "$.total" })).text).toBe("2");
  expect(JSON.parse((await render("/json", { jsonPath: "items[*].id" })).text)).toEqual([1, 2]);
  expect(JSON.parse((await render("/json", { jsonPath: '["items"][0]' })).text)).toEqual({ id: 1, name: "a" });
  const resp = await fetchUrl(server.base + "/json", { cfg: env.cfg() });
  for (const path of ["items[5]", "nope", "items[", "total.x"]) expect(["no_match", "invalid_argument"], path).toContain(thrown(() => renderResponse(resp, options({ jsonPath: path }), limits())).code);
  expect(thrown(() => renderResponse(resp, options({ jsonPath: "items[" }), limits())).message).toContain("position");
  for (const fmt of ["links", "headings", "tables"] as const) expect(thrown(() => renderResponse(resp, options({ resultFormat: fmt }), limits())).code, fmt).toBe("invalid_argument");
  expect(renderResponse(resp, options({ find: "\"name\": \"b\"", findContext: 0 }), limits()).text.trim()).toBe('"name": "b"');
  expect(renderResponse(resp, options({ find: "zzz" }), limits()).text).toBe("0");
  expect(renderResponse(response("{not json", "application/json"), options(), limits()).kind).toBe("text");
  const big = response(JSON.stringify({ a: "x".repeat(2000) }), "application/json");
  expect(renderResponse(big, options(), limits()).text).not.toContain("\n");
});

test("plain text and xml responses are normalized, searched and listed for links while headings, tables and section are rejected", () => {
  const resp = response("linia 1\r\n\r\nlinia 2 https://example.org/a\r\n", "text/plain");
  expect(renderResponse(resp, options({ resultFormat: "text" }), limits()).text).toBe("linia 1\n\nlinia 2 https://example.org/a");
  expect(renderResponse(resp, options({ resultFormat: "links" }), limits()).text).toBe("https://example.org/a");
  expect(renderResponse(resp, options({ find: "linia 2", findContext: 0 }), limits()).text).toBe("linia 2 https://example.org/a");
  const xml = response("<rss><item>a</item></rss>", "application/rss+xml");
  expect(renderResponse(xml, options(), limits()).text).toBe("<rss><item>a</item></rss>");
  expect(thrown(() => renderResponse(resp, options({ resultFormat: "headings" }), limits())).code).toBe("invalid_argument");
  expect(thrown(() => renderResponse(resp, options({ resultFormat: "tables" }), limits())).code).toBe("invalid_argument");
  expect(thrown(() => renderResponse(resp, options({ section: "x", resultFormat: "text" }), limits())).message).toBe("Field section works for HTML responses.");
  expect(renderResponse(response("   \n", "text/plain"), options(), limits()).text).toBe("0");
  expect(renderResponse(resp, options({ resultFormat: "meta" }), limits()).text).toContain("content_type: text/plain");
  expect(renderResponse(response("<!DOCTYPE html><html><body><p>bez typu</p></body></html>", ""), options({ mainOnly: false }), limits()).kind).toBe("html");
});

test("pagination reassembles pages without losing text and cuts on character boundaries", () => {
  const text = Array.from({ length: 300 }, (_, i) => `wiersz ${i} zażółć gęślą jaźń`).join("\n");
  const data = Buffer.from(text);
  let offset = 0;
  const pages: string[] = [];
  for (;;) {
    const page = paginate(text, offset, 500);
    expect(Buffer.byteLength(page.chunk)).toBeLessThanOrEqual(500);
    pages.push(page.chunk);
    expect(page.total).toBe(data.length);
    if (!page.nextOffset) {
      expect(page.omitted).toBe(0);
      break;
    }
    expect(page.omitted).toBeGreaterThan(0);
    expect(["", "\n"]).toContain(data.subarray(offset + Buffer.byteLength(page.chunk), page.nextOffset).toString());
    offset = page.nextOffset;
  }
  expect(pages.join("\n")).toBe(text);
  const multi = "ż".repeat(1000);
  let collected = "";
  offset = 0;
  for (;;) {
    const page = paginate(multi, offset, 101);
    collected += page.chunk;
    if (!page.nextOffset) break;
    offset = page.nextOffset;
  }
  expect(collected).toBe(multi);
  expect(paginate(multi, 1, 10).chunk).toBe("ż".repeat(5));
  expect(thrown(() => paginate("abc", 10, 100)).code).toBe("invalid_argument");
  expect(paginate("", 0, 100).chunk).toBe("");
});

test("jsonSelect handles quoted keys, negative indexes, wildcards and literal stars in keys", () => {
  const data = { "a.b": [10, 20, 30], c: { d: null } };
  expect(jsonSelect(data, '["a.b"][-1]')).toBe(30);
  expect(jsonSelect(data, "c.d")).toBe(null);
  expect(jsonSelect(data, '["a.b"][*]')).toEqual([10, 20, 30]);
  expect(jsonSelect({ "a*b": 42 }, '["a*b"]')).toBe(42);
  expect(jsonSelect({ "a*b": 42 }, "a*b")).toBe(42);
  expect(jsonSelect({ x: [1, 2] }, "x[*]")).toEqual([1, 2]);
  expect(jsonSelect({ x: { a: 1, b: 2 } }, "x[*]")).toEqual([1, 2]);
});

test("jsonSelect does not resolve keys inherited from the object prototype", () => {
  expect(thrown(() => jsonSelect({ a: 1 }, "toString")).code).toBe("no_match");
  expect(thrown(() => jsonSelect({ a: { b: 1 } }, "a.constructor")).code).toBe("no_match");
  expect(jsonSelect({ toString: 5 }, "toString")).toBe(5);
});
