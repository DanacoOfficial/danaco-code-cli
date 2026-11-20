// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy narzędzia SearchWeb. Sprawdzają parser wyników, adres żądania, walidację pól, bramkę
// uprawnień, podgląd i mapowanie odpowiedzi dostawcy na błędy.

import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { ToolRegistry } from "../../../src/tools/tool.ts";
import type { PermissionDecision, ToolResult } from "../../../src/tools/tool.ts";
import { SEARCH, SITE_PATTERN, parseResults, requestAddress, resolveTarget, searchTool } from "../../../src/tools/web/search.ts";
import { readWebSettings } from "../../../src/tools/web/config.ts";
import { TestEnv, TestServer, fixture, previewEvents, testContext } from "./helpers.ts";

/** Adres bazowy dostawcy wyszukiwania używany przez parser. */
const BASE = "https://html.duckduckgo.com/html/";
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
  server.hits.length = 0;
  env = new TestEnv({ DANACO_TOOLS_WEB_SEARCH_URL: "" });
  env.set("DANACO_TOOLS_WEB_SEARCH_URL", server.base + "/search/duckduckgo-html.html");
});
afterEach(() => env.cleanup());

/** Wyniki parsera dla podanego HTML z domyślnym limitem fragmentu. */
const parse = (html: string) => parseResults(html, BASE, 400);

test("the provider layout parser skips advertisements, unwraps redirects and attaches snippets", () => {
  const rows = parse(fixture("duckduckgo-html.html"));
  expect(rows.map((row) => row.url)).toEqual(["https://docs.python.org/3/library/unittest.mock.html", "https://example.org/artykul?a=1&b=2", "https://example.net/"]);
  expect(rows[0]?.title).toBe("unittest.mock — mock object library");
  expect(rows[0]?.snippet).toBe("Pozwala zastępować części systemu w testach.");
  expect(rows[1]?.title).toBe("Artykuł o testach");
  expect(rows[1]?.snippet).toBe("Drugi wynik z pogrubieniem.");
  expect(rows[2]?.snippet).toBe("");
});

test("a changed layout falls back to links inside h2/h3 headings and drops relative or script links", () => {
  const rows = parse(fixture("changed-layout.html"));
  expect(rows.map((row) => [row.title, row.url, row.snippet])).toEqual([
    ["Pierwszy wynik", "https://example.org/pierwszy", "Opis pierwszego wyniku."],
    ["Drugi wynik", "https://example.net/drugi", "Opis drugiego."],
  ]);
});

test("the lite layout with result-link and result-snippet classes is recognized", () => {
  expect(parse(fixture("lite.html"))).toEqual([{ title: "Wynik lite", url: "https://example.org/lite", snippet: "Fragment w układzie lite." }]);
});

test("pages without results, empty HTML and links without href yield an empty list", () => {
  expect(parse(fixture("no-results.html"))).toEqual([]);
  expect(parse("")).toEqual([]);
  expect(parse("<a class='result__a'>bez adresu</a><<<")).toEqual([]);
});

test("duplicate addresses and non-http targets are dropped and snippets are limited", () => {
  const html = '<a class="result__a" href="https://a.test/">A</a><a class="result__a" href="https://a.test/">A bis</a><a class="result__a" href="ftp://a.test/">F</a><a class="result__a" href="mailto:x@a.test">M</a>';
  expect(parse(html).map((row) => row.title)).toEqual(["A"]);
  const long = '<a class="result__a" href="https://a.test/">A</a><div class="result__snippet">' + "x".repeat(1000) + "</div>";
  expect(parse(long)[0]?.snippet.length).toBe(400);
});

test("an advertisement snippet is not attached to the previous result", () => {
  const html = '<div class="result"><a class="result__a" href="https://b.test/">B</a></div><div class="result result--ad"><a class="result__a" href="https://ad.test/">Reklama</a><div class="result__snippet">REKLAMA snippet</div></div>';
  expect(parse(html)).toEqual([{ title: "B", url: "https://b.test/", snippet: "" }]);
});

test("resolveTarget unwraps uddg only for the provider domain, its subdomains and the base host", () => {
  const foreign = "https://notduckduckgo.com/page?uddg=https%3A%2F%2Fa.test%2F";
  expect(resolveTarget(foreign, BASE)).toBe(foreign);
  expect(resolveTarget("https://duckduckgo.com/l/?uddg=https%3A%2F%2Fa.test%2F", BASE)).toBe("https://a.test/");
  expect(resolveTarget("https://x.duckduckgo.com/l/?uddg=https%3A%2F%2Fa.test%2F", BASE)).toBe("https://a.test/");
  expect(resolveTarget("//duckduckgo.com/y.js?ad_provider=x", BASE)).toBe("");
  expect(resolveTarget("/relative", BASE)).toBe("");
});

test("request addresses carry only the query and a region for known languages", () => {
  const settings = readWebSettings({});
  const query = new URL(requestAddress("a", "pt-BR", settings));
  expect(query.searchParams.get("kl")).toBe("br-pt");
  expect(SITE_PATTERN.test("a..b")).toBe(false);
  expect(SITE_PATTERN.test("docs.python.org")).toBe(true);
  const plain = new URL(requestAddress("a b", "", settings));
  expect([plain.protocol, plain.host, plain.pathname]).toEqual(["https:", "html.duckduckgo.com", "/html/"]);
  expect([...plain.searchParams.entries()]).toEqual([["q", "a b"]]);
  expect([...new URL(requestAddress("a", "pl", settings)).searchParams.entries()]).toEqual([["q", "a"], ["kl", "pl-pl"]]);
  expect([...new URL(requestAddress("a", "sv", settings)).searchParams.entries()]).toEqual([["q", "a"]]);
  expect(requestAddress("a", "", readWebSettings({ DANACO_TOOLS_WEB_SEARCH_URL: "http://p.test/s?x=1" }))).toBe("http://p.test/s?x=1&q=a");
});

/** Wynik wywołania narzędzia w postaci wygodnej dla asercji. */
interface Outcome {
  ok: boolean;
  text: string;
  code: string;
  data: Record<string, unknown>;
  result?: ToolResult;
}

/** Wywołuje SearchWeb przez rejestr ze środowiskiem testu i zwraca wynik dla asercji. */
async function search(args: Record<string, unknown>, decision: PermissionDecision = { behavior: "allow" }): Promise<Outcome> {
  const registry = new ToolRegistry();
  registry.register(searchTool({ env: env.env }));
  const result = await registry.call(SEARCH, args, testContext(env, decision));
  if (result.ok) return { ok: true, text: result.value.text ?? "", code: "", data: (result.value.data ?? {}) as Record<string, unknown>, result: result.value };
  return { ok: false, text: "ERR " + result.error.code + ": " + result.error.message, code: result.error.code, data: {} };
}

/** Treść wyniku bez pierwszego wiersza z etag. */
function body(text: string): string {
  return text.replace(/^@ etag=[0-9a-f]+\n/, "");
}

test("SearchWeb returns a numbered list with title, address and snippet plus structured results", async () => {
  const result = await search({ query: "unittest mock" });
  expect(result.ok).toBe(true);
  expect(result.data["count"]).toBe(3);
  expect(Object.keys((result.data["results"] as Array<Record<string, unknown>>)[0]!).sort()).toEqual(["snippet", "title", "url"]);
  expect(result.data["provider"]).toBe("127.0.0.1");
  const text = body(result.text);
  expect(text.startsWith("1. unittest.mock — mock object library\n   https://docs.python.org/3/library/unittest.mock.html\n")).toBe(true);
  expect(text).toContain("\n\n2. Artykuł o testach\n");
  expect(result.result?.view.root.children?.[0]?.kind).toBe("table");
});

test("limit restricts the results and defaults to eight with a 1–10 schema range", async () => {
  expect((await search({ query: "x", limit: 2 })).data["count"]).toBe(2);
  expect((await search({ query: "x" })).data["count"]).toBe(3);
  const properties = searchTool({ env: env.env }).inputSchema.properties;
  expect([properties["limit"]?.minimum, properties["limit"]?.maximum]).toEqual([1, 10]);
  expect(properties["limit"]?.description).toContain("Default: 8.");
});

test("invalid arguments are rejected without a request", async () => {
  for (const args of [{ query: "x", limit: 0 }, { query: "x", limit: 21 }, { query: "   " }, { query: "x", site: "a b/c d" }, { query: "x", lang: "pl_PL!" }, {}, { query: "x".repeat(501) }]) expect((await search(args)).ok, JSON.stringify(args)).toBe(false);
  expect(server.hits).toEqual([]);
});

test("only the query is sent with a generic user agent and no cookies or authorization", async () => {
  await search({ query: "zażółć gęślą" });
  const [method, path, headers] = server.hits[0]!;
  expect(method).toBe("GET");
  expect([...new URL(path, "http://x").searchParams.entries()]).toEqual([["q", "zażółć gęślą"]]);
  expect(headers["user-agent"]).toBe("Danaco Code CLI");
  expect(headers["user-agent"]).not.toContain("@");
  for (const name of ["cookie", "authorization", "referer", "x-api-key"]) expect(name in headers, name).toBe(false);
});

test("site and language are added to the request as the site: operator, kl region and Accept-Language", async () => {
  await search({ query: "mock", site: "https://Docs.Python.org/3/", lang: "pl" });
  const [, path, headers] = server.hits[0]!;
  expect([...new URL(path, "http://x").searchParams.entries()]).toEqual([["q", "site:docs.python.org mock"], ["kl", "pl-pl"]]);
  expect(headers["accept-language"]).toBe("pl");
});

test("an empty results page yields no results without error and an unrecognized page is a network error", async () => {
  env.set("DANACO_TOOLS_WEB_SEARCH_URL", `${server.base}/search/no-results.html`);
  const empty = await search({ query: "x" });
  expect(empty.ok).toBe(true);
  expect([empty.data["count"], body(empty.text)]).toEqual([0, "No results."]);
  env.set("DANACO_TOOLS_WEB_SEARCH_URL", `${server.base}/search/unrecognized.html`);
  const broken = await search({ query: "x" });
  expect(broken.ok).toBe(false);
  expect(broken.text).toMatch(/^ERR network: No results were recognized/);
});

test("provider statuses map to tool errors including 202 as limit", async () => {
  for (const [status, code] of [[202, "limit"], [429, "limit"], [403, "permission"], [404, "not_found"]] as Array<[number, string]>) {
    env.set("DANACO_TOOLS_WEB_SEARCH_URL", `${server.base}/search-status/${status}`);
    const result = await search({ query: "x" });
    expect(result.ok, String(status)).toBe(false);
    expect(result.text, String(status)).toMatch(new RegExp(`^ERR ${code}: `));
  }
});

test("the provider address passes the same SSRF checks and HOSTS_DENIED as Fetch", async () => {
  env.set("DANACO_TOOLS_WEB_LOCAL_ALLOWED", "0");
  for (const provider of [`${server.base}/search/duckduckgo-html.html`, "http://169.254.169.254/latest/", "http://10.0.0.5/html/"]) {
    env.set("DANACO_TOOLS_WEB_SEARCH_URL", provider);
    const result = await search({ query: "x" });
    expect(result.ok, provider).toBe(false);
    expect(result.text, provider).toMatch(/^ERR ssrf_blocked: /);
  }
  expect(server.hits).toEqual([]);
  env.set("DANACO_TOOLS_WEB_LOCAL_ALLOWED", "1");
  env.set("DANACO_TOOLS_WEB_SEARCH_URL", `${server.base}/search/duckduckgo-html.html`);
  env.set("DANACO_TOOLS_WEB_HOSTS_DENIED", "127.0.0.1");
  expect((await search({ query: "x" })).text).toMatch(/^ERR ssrf_blocked: /);
});

test("the SearchWeb schema requires query, forbids unknown fields and has a read-only annotation", () => {
  const tool = searchTool({ env: env.env });
  expect(tool.inputSchema.required).toEqual(["query"]);
  expect(tool.inputSchema.additionalProperties).toBe(false);
  for (const field of ["query", "limit", "site", "lang"]) expect(field in tool.inputSchema.properties, field).toBe(true);
  expect(tool.annotations?.readOnlyHint).toBe(true);
  expect(tool.description).toContain("# Instructions");
  expect(tool.description).not.toContain("danaco_");
});

test("preview events after a search carry the count and up to the configured number of first addresses, and errors carry the error state", async () => {
  await search({ query: "unittest mock" });
  let event = previewEvents(env.root).pop()!;
  expect([event["kind"], event["tool"], event["state"], event["target"], event["summary"]]).toEqual(["web", "SearchWeb", "ok", "unittest mock", "3 results"]);
  expect(event["hits"]).toEqual({ count: 3, first: ["https://docs.python.org/3/library/unittest.mock.html", "https://example.org/artykul?a=1&b=2", "https://example.net/"] });
  env.set("DANACO_TOOLS_WEB_SEARCH_FIRST_HITS", "2");
  await search({ query: "unittest mock" });
  event = previewEvents(env.root).pop()!;
  expect(event["hits"]).toEqual({ count: 3, first: ["https://docs.python.org/3/library/unittest.mock.html", "https://example.org/artykul?a=1&b=2"] });
  env.set("DANACO_TOOLS_WEB_SEARCH_URL", `${server.base}/search-status/404`);
  await search({ query: "zły" });
  event = previewEvents(env.root).pop()!;
  expect([event["tool"], event["state"], event["target"]]).toEqual(["SearchWeb", "error", "zły"]);
  env.set("DANACO_TOOLS_WEB_SEARCH_URL", `${server.base}/search/duckduckgo-html.html`);
  env.set("DANACO_TOOLS_WEB_PREVIEW_ENABLED", "0");
  expect((await search({ query: "x" })).ok).toBe(true);
});

test("the permission gate is consulted before the provider request and a denial stops the search", async () => {
  const denied = await search({ query: "x" }, { behavior: "deny", reason: "no network" });
  expect(denied.code).toBe("permission");
  expect(server.hits).toEqual([]);
});
