// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Narzędzie `SearchWeb`: zapytanie do dostawcy wyszukiwania HTML bez klucza API przez transport i
// politykę sieci narzędzia Fetch, parser wyników (układ dostawcy, lite i zapasowy po nagłówkach),
// schemat wejścia, zdarzenia podglądu i wynik z widokiem tabeli.

import { ToolError } from "../tool.ts";
import type { JsonSchemaProperty, ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import { panel, table, viewModel } from "../../view/index.ts";
import type { EnvSource } from "../../config/index.ts";
import { integerArgument, textArgument } from "./args.ts";
import type { Args } from "./args.ts";
import { DEFAULT_SEARCH_URL, fetchConfig, readWebSettings } from "./config.ts";
import type { WebSettings } from "./config.ts";
import { tokenize } from "./html.ts";
import { fetchUrl } from "./http.ts";
import { emitWeb } from "./preview.ts";
import { decodeBody } from "./render.ts";
import { asToolError, etagOf, httpError, previewSettings, requireNetwork } from "./runtime.ts";
import type { Resolver } from "./url.ts";

const SEARCH = "SearchWeb";

/** Wzorzec nazwy domeny w polu `site`. */
const SITE_PATTERN = /^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)*$/;
/** Wzorzec kodu języka w polu `lang` (pl, en-US). */
const LANG_PATTERN = /^[A-Za-z]{2,3}(-[A-Za-z]{2})?$/;
/** Regiony dostawcy dla pełnych kodów język-kraj. */
const FULL_REGIONS: Record<string, string> = { "pt-br": "br-pt", "en-gb": "uk-en", "en-au": "au-en", "en-ca": "ca-en", "de-at": "at-de", "de-ch": "ch-de", "fr-be": "be-fr", "fr-ca": "ca-fr", "fr-ch": "ch-fr", "es-mx": "mx-es", "es-ar": "ar-es" };
/** Regiony dostawcy (parametr `kl`) dla najczęstszych języków. */
const REGIONS: Record<string, string> = { pl: "pl-pl", en: "us-en", de: "de-de", fr: "fr-fr", es: "es-es", it: "it-it", cs: "cz-cs", sk: "sk-sk", uk: "ua-uk", ru: "ru-ru", nl: "nl-nl", pt: "pt-pt" };
/** Klasy odnośnika tytułu w układach dostawcy. */
const TITLE_CLASSES = new Set(["result__a", "result-link"]);
/** Znaczniki bez zamknięcia pomijane przy liczeniu zagnieżdżenia. */
const VOID_TAGS = new Set(["br", "img", "hr", "input", "meta", "link", "wbr"]);
/** Nazwa domeny dostawcy domyślnego, której przekierowania `uddg` są rozwijane. */
const PROVIDER_DOMAIN = "duckduckgo.com";

interface SearchHit {
  title: string;
  url: string;
  snippet: string;
}

/**
 * Zależności definicji narzędzia: środowisko, z którego powstaje schemat wejścia, oraz resolver
 * nazw podmieniany w testach. Wywołanie czyta ustawienia wyłącznie ze środowiska kontekstu.
 */
interface SearchDeps {
  env?: EnvSource;
  resolver?: Resolver;
}

/** Host adresu albo pusty napis dla adresu niepoprawnego. */
function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

/**
 * Adres wyniku: rozwija przekierowanie dostawcy (`uddg`), odrzuca reklamy (`/y.js`) i adresy
 * spoza http/https.
 */
function resolveTarget(href: string, base: string): string {
  let absolute: URL;
  try {
    absolute = new URL(href.trim(), base);
  } catch {
    return "";
  }
  const host = absolute.hostname.toLowerCase();
  if (host === PROVIDER_DOMAIN || host.endsWith("." + PROVIDER_DOMAIN) || host === hostOf(base)) {
    const target = absolute.searchParams.get("uddg");
    if (!target || absolute.pathname.startsWith("/y.js")) return "";
    try {
      absolute = new URL(target);
    } catch {
      return "";
    }
  }
  if ((absolute.protocol !== "http:" && absolute.protocol !== "https:") || !absolute.hostname) return "";
  return absolute.href;
}

function squash(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * Zbiera trójki (tytuł, adres, fragment) ze zdarzeń tokenizera: tytuł z odnośnika o klasie wyniku
 * (w trybie `loose` z każdego odnośnika w nagłówku h2/h3), fragment z elementu o klasie
 * zawierającej `snippet`; reklamy (`result--ad`) i powtórzone adresy są pomijane.
 */
class ResultParser {
  readonly results: SearchHit[] = [];
  readonly #base: string;
  readonly #loose: boolean;
  readonly #snippetMax: number;
  #advertisement = false;
  #heading = 0;
  #capture = "";
  #captureTag = "";
  #depth = 0;
  #buffer: string[] = [];
  #href = "";
  #added = false;

  /** Parser dla adresu bazowego dostawcy; `loose` włącza tryb zapasowy po nagłówkach. */
  constructor(base: string, loose: boolean, snippetMax: number) {
    this.#base = base;
    this.#loose = loose;
    this.#snippetMax = snippetMax;
  }

  /** Rozpoczyna zbieranie tekstu tytułu albo fragmentu do zamknięcia znacznika. */
  #begin(kind: string, tag: string): void {
    this.#capture = kind;
    this.#captureTag = tag;
    this.#depth = 1;
    this.#buffer = [];
  }

  /** Znacznik otwierający: reklamy, nagłówki h2/h3, odnośnik tytułu albo element fragmentu. */
  start(tag: string, attrs: Record<string, string>): void {
    const classes = new Set((attrs["class"] ?? "").split(/\s+/).filter((name) => name));
    if (this.#capture) {
      if (tag === this.#captureTag && !VOID_TAGS.has(tag)) this.#depth++;
      return;
    }
    if (classes.has("result--ad")) this.#advertisement = true;
    else if (classes.has("result") || classes.has("web-result")) this.#advertisement = false;
    if (tag === "h2" || tag === "h3") this.#heading++;
    const titleLink = [...classes].some((name) => TITLE_CLASSES.has(name)) || (this.#loose && this.#heading > 0);
    if (tag === "a" && attrs["href"] && titleLink) {
      this.#href = attrs["href"];
      this.#begin("title", tag);
    } else if (!VOID_TAGS.has(tag) && [...classes].some((name) => name.includes("snippet"))) this.#begin("snippet", tag);
  }

  /** Znacznik zamykający: koniec zbierania tekstu, dodanie wyniku albo fragmentu. */
  end(tag: string): void {
    if ((tag === "h2" || tag === "h3") && this.#heading > 0) this.#heading--;
    if (!this.#capture || tag !== this.#captureTag) return;
    this.#depth--;
    if (this.#depth > 0) return;
    const text = squash(this.#buffer.join(""));
    const kind = this.#capture;
    this.#capture = "";
    if (kind === "title") this.#addResult(text);
    else if (this.#added && this.results.length > 0 && !this.results[this.results.length - 1]!.snippet) this.results[this.results.length - 1]!.snippet = text.slice(0, this.#snippetMax);
  }

  /** Tekst zbierany tylko wewnątrz tytułu albo fragmentu. */
  text(data: string): void {
    if (this.#capture) this.#buffer.push(data);
  }

  /** Dodaje wynik, gdy adres jest poprawny, niepowtórzony i nie pochodzi z reklamy. */
  #addResult(title: string): void {
    const url = this.#advertisement ? "" : resolveTarget(this.#href, this.#base);
    this.#added = Boolean(url && title && this.results.every((item) => item.url !== url));
    if (this.#added) this.results.push({ title, url, snippet: "" });
  }
}

/** Lista wyników; gdy układ ze znanymi klasami nic nie daje, drugi przebieg w trybie `loose`. */
function parseResults(html: string, base: string, snippetMax: number): SearchHit[] {
  for (const loose of [false, true]) {
    const parser = new ResultParser(base, loose, snippetMax);
    tokenize(html, { start: (tag, attrs) => parser.start(tag, attrs), end: (tag) => parser.end(tag), text: (data) => parser.text(data) });
    if (parser.results.length > 0) return parser.results;
  }
  return [];
}

/** Zwraca (zapytanie z operatorem site:, zapytanie bez operatora) i waliduje pola query oraz site. */
function buildQuery(args: Args, settings: WebSettings): [string, string] {
  const query = textArgument(args, "query", true, 1, settings.SEARCH_MAX_QUERY);
  if (!query) throw new ToolError("invalid_argument", "Field query must not be empty.");
  const site = textArgument(args, "site", false, 1, 253);
  if (!site) return [query, query];
  const host = hostOf(site.includes("//") ? site : "http://" + site);
  if (!host || !SITE_PATTERN.test(host)) throw new ToolError("invalid_argument", "Field site must be a domain name, e.g. example.org.");
  return ["site:" + host + " " + query, query];
}

/** Lista nazw domen z pola tablicowego; każdą sprawdza wzorcem nazwy domeny. */
function domainList(args: Args, name: string): string[] {
  const value = args[name];
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new ToolError("invalid_argument", "Field " + name + " must be an array of domain names.");
  const domains: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") throw new ToolError("invalid_argument", "Field " + name + " must contain only domain names.");
    const host = hostOf(item.includes("//") ? item : "http://" + item.trim());
    if (!host || !SITE_PATTERN.test(host)) throw new ToolError("invalid_argument", "Field " + name + " must contain domain names, e.g. example.org.");
    domains.push(host);
  }
  return domains;
}

/** Host należy do domeny, gdy jest nią albo jej poddomeną. */
function hostMatchesDomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith("." + domain);
}

/** Filtruje wyniki listami domen: dozwolone zawężają (gdy niepuste), zablokowane usuwają. */
function filterByDomains(rows: SearchHit[], allowed: readonly string[], blocked: readonly string[]): SearchHit[] {
  if (allowed.length === 0 && blocked.length === 0) return rows;
  return rows.filter((row) => {
    const host = hostOf(row.url);
    if (allowed.length > 0 && !allowed.some((domain) => hostMatchesDomain(host, domain))) return false;
    return !blocked.some((domain) => hostMatchesDomain(host, domain));
  });
}

/**
 * Adres żądania do dostawcy: parametr `q` oraz (dla znanego języka) region `kl`; nic poza tym.
 */
function requestAddress(sentQuery: string, lang: string, settings: WebSettings): string {
  const params = new URLSearchParams({ q: sentQuery });
  const lowered = lang.toLowerCase();
  const region = lang ? FULL_REGIONS[lowered] ?? REGIONS[lowered.split("-")[0] ?? ""] : undefined;
  if (region) params.set("kl", region);
  const base = settings.SEARCH_URL.trim() || DEFAULT_SEARCH_URL;
  return base + (base.includes("?") ? "&" : "?") + params.toString();
}

/** Tekst wyniku: `n. tytuł`, adres i fragment w wierszach, bloki rozdzielone pustym wierszem. */
function resultsText(rows: SearchHit[]): string {
  if (rows.length === 0) return "No results.";
  return rows.map((row, index) => [index + 1 + ". " + row.title, "   " + row.url, ...(row.snippet ? ["   " + row.snippet] : [])].join("\n")).join("\n\n");
}

/**
 * Obsługa `SearchWeb`: walidacja, kontrola uprawnień, żądanie do dostawcy, parser, podgląd i wynik.
 */
async function searchHandler(args: Args, context: ToolContext, deps: SearchDeps): Promise<ToolResult> {
  const env = context.env;
  const settings = readWebSettings(env);
  const [sent, query] = buildQuery(args, settings);
  const limit = integerArgument(args, "limit", settings.SEARCH_DEFAULT_LIMIT, 1, settings.SEARCH_MAX_LIMIT);
  const lang = textArgument(args, "lang", false, 1, 10);
  if (lang && !LANG_PATTERN.test(lang)) throw new ToolError("invalid_argument", "Field lang must be a language code, e.g. pl or en-US.");
  const allowed = domainList(args, "allowed_domains");
  const blocked = domainList(args, "blocked_domains");
  const preview = previewSettings(settings, context);
  const fail = (error: ToolError): ToolError => {
    emitWeb(preview, SEARCH, "error", query, error.message);
    return error;
  };
  await requireNetwork(context, SEARCH, args, query);
  const url = requestAddress(sent, lang, settings);
  let resp;
  try {
    resp = await fetchUrl(url, { cfg: fetchConfig(settings, env), ...(lang ? { headers: { "Accept-Language": lang } } : {}), clock: context.clock, ...(deps.resolver ? { resolver: deps.resolver } : {}) });
  } catch (failure) {
    const error = asToolError(failure);
    throw error instanceof ToolError ? fail(error) : error;
  }
  const failure = httpError(resp);
  if (failure) throw fail(failure);
  if (resp.status === 202) throw fail(new ToolError("limit", "The search provider refused to serve the request (HTTP 202).", "Retry the query later."));
  const [html] = decodeBody(resp.body, resp.headers["content-type"] ?? "", "", settings.CHARSET_SNIFF_BYTES);
  const parsed = parseResults(html, resp.url || url, settings.SEARCH_MAX_SNIPPET);
  if (parsed.length === 0 && !html.includes("no-results") && !html.includes("No results"))
    throw fail(new ToolError("network", "No results were recognized in the provider response.", "The page layout may have changed; use Fetch with the search engine address."));
  const rows = filterByDomains(parsed, allowed, blocked).slice(0, limit);
  emitWeb(preview, SEARCH, "ok", query, rows.length + " results", { hits: { count: rows.length, first: rows.slice(0, settings.SEARCH_FIRST_HITS).map((row) => row.url) } });
  const text = resultsText(rows);
  const data = { query, count: rows.length, results: rows, provider: hostOf(url), etag: etagOf(text, settings.ETAG_LENGTH) };
  const view = viewModel({
    ...panel(SEARCH + ": " + query),
    children: [table([{ key: "title", label: "title" }, { key: "url", label: "url" }, { key: "snippet", label: "snippet" }], rows.map((row) => [{ text: row.title, href: row.url }, row.url, row.snippet]))],
  }, { source: SEARCH + " " + query, createdAtMs: context.clock.now() });
  return { view, data, text: "@ etag=" + data.etag + "\n" + text };
}

/** Opis narzędzia dla modelu. */
const SEARCH_DESCRIPTION = `Searches the web and returns a list of results: title, address and snippet.

# Instructions
- The search engine is HTML DuckDuckGo without an API key; the request goes through the HTTP client and address safeguards (SSRF) of the Fetch tool.
- Only the query (with the site: operator when site is given) and, when lang is given, the region and language reach the provider.
- The content of a found page is fetched by Fetch with the result address; SearchWeb returns only titles, addresses and snippets.
- limit restricts the number of results (1–10; the provider returns one page); site narrows the search to a domain.
- allowed_domains keeps only results from the given domains (or their subdomains); blocked_domains drops results from the given domains.

Do NOT use to fetch a known address; Fetch serves that purpose. Do NOT put passwords, tokens or confidential data in the query.

Example: query "unittest mock patch", site "docs.python.org", limit 5.`;

/** Właściwości schematu `SearchWeb` z wartościami domyślnymi z ustawień. */
function searchProperties(settings: WebSettings): Record<string, JsonSchemaProperty> {
  return {
    query: { type: "string", description: "Search engine query (up to " + settings.SEARCH_MAX_QUERY + " characters). Default: none (required)." },
    limit: { type: "integer", minimum: 1, maximum: settings.SEARCH_MAX_LIMIT, description: "Largest number of results (1–" + settings.SEARCH_MAX_LIMIT + "). Default: " + settings.SEARCH_DEFAULT_LIMIT + "." },
    site: { type: "string", description: "Domain the search is narrowed to (example.org). Default: whole web." },
    lang: { type: "string", description: "Language of results as a code (pl, en, en-US). Default: provider setting." },
    allowed_domains: { type: "array", items: { type: "string" }, description: "Only results whose domain matches one of these (or a subdomain) are kept. Default: all domains." },
    blocked_domains: { type: "array", items: { type: "string" }, description: "Results whose domain matches one of these (or a subdomain) are dropped. Default: none." },
  };
}

/**
 * Definicja narzędzia `SearchWeb`; schemat odzwierciedla ustawienia środowiska z zależności,
 * a bez niego wartości domyślne grupy.
 */
function searchTool(deps: SearchDeps = {}): ToolDefinition {
  const settings = readWebSettings(deps.env ?? {});
  return {
    name: SEARCH,
    title: "Web search",
    description: SEARCH_DESCRIPTION,
    inputSchema: { type: "object", properties: searchProperties(settings), required: ["query"], additionalProperties: false },
    sideEffects: "network",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    run: (input, context) => searchHandler(input, context, deps),
  };
}

/** Czy `SearchWeb` jest na liście narzędzi (`SEARCH_ENABLED` w 0/false usuwa je). */
function searchEnabled(env: EnvSource): boolean {
  return readWebSettings(env).SEARCH_ENABLED;
}

export { SEARCH, SEARCH_DESCRIPTION, SITE_PATTERN, LANG_PATTERN, searchTool, searchEnabled, parseResults, resolveTarget, buildQuery, requestAddress, resultsText, domainList, filterByDomains, hostMatchesDomain };
export type { SearchHit, SearchDeps };
