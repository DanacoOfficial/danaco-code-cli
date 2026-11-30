// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: web/search (program web narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzie wyszukiwania w sieci, które kieruje zapytania
//   do dostawcy zwracającego wyniki w postaci HTML, scala i odpowtarza wyniki, opcjonalnie
//   pobiera treść czołowych pozycji oraz zwraca wynik w ustalonym formacie.
// Zależności: moduły standardowe `node:crypto` i `node:fs`, klasa błędu oraz typy z sektora
//   współdzielonego narzędzi natywnych, a także moduły `args`, `config`, `fetch`, `html`,
//   `http`, `render`, `runtime` i `single` programu web.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { ToolError, errorText } from "../core/index.ts";
import type { JsonSchemaProperty, ToolContext, ToolDefinition, ToolResult } from "../core/index.ts";
import { choiceArgument, integerArgument, textArgument } from "./args.ts";
import type { Args } from "./args.ts";
import { DEFAULT_SEARCH_URL, fetchConfig, readWebSettings } from "./config.ts";
import type { WebSettings } from "./config.ts";
import { parallel, sharedBody } from "./fetch.ts";
import type { WebDeps } from "./fetch.ts";
import { tokenize } from "./html.ts";
import { fetchUrl } from "./http.ts";
import { decodeBody } from "./render.ts";
import type { RenderOptions } from "./render.ts";
import { AREA, SHARED_PROPERTIES, asToolError, cacheDirectory, cleanAddress, etagOf, httpError, requireNetwork, resultLimit, resultShape, shaped, shortAddress, webView } from "./runtime.ts";
import type { Shape } from "./runtime.ts";
import { fetchOne } from "./single.ts";
import type { Run } from "./single.ts";

/** Nazwa narzędzia wyszukiwania w sieci. */
const SEARCH = "SearchWeb";

const SITE_PATTERN = /^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)*$/;
const LANG_PATTERN = /^[A-Za-z]{2,3}(-[A-Za-z]{2})?$/;
/** Regiony dostawcy dla pełnych kodów język-kraj. */
const FULL_REGIONS: Record<string, string> = { "pt-br": "br-pt", "en-gb": "uk-en", "en-au": "au-en", "en-ca": "ca-en", "de-at": "at-de", "de-ch": "ch-de", "fr-be": "be-fr", "fr-ca": "ca-fr", "fr-ch": "ch-fr", "es-mx": "mx-es", "es-ar": "ar-es" };
/** Regiony dostawcy (parametr `kl`) dla najczęstszych języków. */
const REGIONS: Record<string, string> = { pl: "pl-pl", en: "us-en", de: "de-de", fr: "fr-fr", es: "es-es", it: "it-it", cs: "cz-cs", sk: "sk-sk", uk: "ua-uk", ru: "ru-ru", nl: "nl-nl", pt: "pt-pt" };
/** Okresy pola `since` i ich zapis u dostawcy (parametr `df`). */
const PERIODS: Record<string, string> = { day: "d", week: "w", month: "m", year: "y" };
const TITLE_CLASSES = new Set(["result__a", "result-link"]);
const VOID_TAGS = new Set(["br", "img", "hr", "input", "meta", "link", "wbr"]);
const PROVIDER_DOMAIN = "duckduckgo.com";
const SEARCH_WORKERS = 3;
const FETCH_TOP_PARAGRAPHS = 3;

const SEARCH_DESCRIPTION = `Wyszukuje w sieci i zwraca wyniki w dwóch wierszach na pozycję: „N. tytuł — adres” i fragment.

# Instrukcje
- queries przyjmuje kilka zapytań naraz; wyniki są scalane, a powtórzone adresy usuwane.
- fetch_top pobiera treść N pierwszych wyników w tym samym wywołaniu i wstawia pod tytułem akapity najtrafniejsze dla zapytania (zamiast osobnych wywołań Fetch).
- site zawęża wyszukiwanie do domeny, exclude_sites pomija domeny, since ogranicza wiek wyników, lang ustawia język i region.
- Adres wyniku jest zapisany bez https:// i bez parametrów śledzących; Fetch przyjmuje go w tej postaci.
- Powtórzone zapytanie wraca z pamięci podręcznej sesji; cache=bypass wymusza nowe wyszukiwanie.
- Gdy wyników jest więcej niż limit, ostatni wiersz „+N: cursor=K” podaje liczbę pozostałych wyników i cursor kolejnej strony.
- Do dostawcy trafia wyłącznie zapytanie z operatorami site: oraz język, region i okres, gdy je podano.

NIE należy używać do pobierania znanego adresu; służy do tego Fetch. NIE należy umieszczać w zapytaniu haseł, tokenów ani danych poufnych.

Przykład: query "bun test coverage threshold", site "bun.sh", fetch_top 1.`;

/**
 * Pojedynczy wynik wyszukiwania: pole `title` zawiera tytuł pozycji, pole `url` adres
 * zasobu, a pole `snippet` fragment opisu zwrócony przez dostawcę.
 */
interface SearchHit {
  title: string;
  url: string;
  snippet: string;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

/** Adres wyniku: rozwija przekierowanie dostawcy (`uddg`), odrzuca reklamy i adresy spoza http/https. */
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
  return cleanAddress(absolute.href);
}

function squash(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * Zbiera wyniki ze zdarzeń tokenizera: tytuł z odnośnika o klasie wyniku (w trybie `loose` z
 * każdego odnośnika w nagłówku h2/h3), fragment z elementu o klasie zawierającej `snippet`;
 * reklamy i powtórzone adresy są pomijane.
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

  constructor(base: string, loose: boolean, snippetMax: number) {
    this.#base = base;
    this.#loose = loose;
    this.#snippetMax = snippetMax;
  }

  #begin(kind: string, tag: string): void {
    this.#capture = kind;
    this.#captureTag = tag;
    this.#depth = 1;
    this.#buffer = [];
  }

  /** Znacznik bloku wyniku ustawia albo zdejmuje oznaczenie reklamy; nagłówek zwiększa licznik nagłówków. */
  #enter(tag: string, classes: string[]): void {
    if (classes.includes("result--ad")) this.#advertisement = true;
    else if (classes.includes("result") || classes.includes("web-result")) this.#advertisement = false;
    if (tag === "h2" || tag === "h3") this.#heading++;
  }

  /** Czy odnośnik jest tytułem wyniku: klasa wyniku albo (w trybie `loose`) położenie w nagłówku. */
  #titleLink(tag: string, href: string | undefined, classes: string[]): boolean {
    if (tag !== "a" || !href) return false;
    return classes.some((name) => TITLE_CLASSES.has(name)) || (this.#loose && this.#heading > 0);
  }

  start(tag: string, attrs: Record<string, string>): void {
    if (this.#capture) {
      if (tag === this.#captureTag && !VOID_TAGS.has(tag)) this.#depth++;
      return;
    }
    const classes = (attrs["class"] ?? "").split(/\s+/).filter((name) => name);
    this.#enter(tag, classes);
    if (this.#titleLink(tag, attrs["href"], classes)) {
      this.#href = attrs["href"] ?? "";
      this.#begin("title", tag);
    } else if (!VOID_TAGS.has(tag) && classes.some((name) => name.includes("snippet"))) this.#begin("snippet", tag);
  }

  end(tag: string): void {
    if ((tag === "h2" || tag === "h3") && this.#heading > 0) this.#heading--;
    if (!this.#capture || tag !== this.#captureTag) return;
    this.#depth--;
    if (this.#depth > 0) return;
    const text = squash(this.#buffer.join(""));
    const kind = this.#capture;
    this.#capture = "";
    const last = this.results[this.results.length - 1];
    if (kind === "title") this.#addResult(text);
    else if (this.#added && last !== undefined && !last.snippet) last.snippet = text.length > this.#snippetMax ? text.slice(0, this.#snippetMax - 1) + "…" : text;
  }

  text(data: string): void {
    if (this.#capture) this.#buffer.push(data);
  }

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

/** Nazwa domeny z pola site albo exclude_sites; wartość niebędąca domeną to błąd. */
function domainOf(value: string, field: string): string {
  const host = hostOf(value.includes("//") ? value : "http://" + value);
  if (!host || !SITE_PATTERN.test(host)) throw new ToolError("invalid_argument", "Pole " + field + " musi zawierać nazwę domeny, np. example.org.");
  return host;
}

/** Zapytania wywołania z pól query i queries: przycięte, bez powtórzeń, w granicach limitu. */
function queryList(args: Args, settings: WebSettings): string[] {
  const list: string[] = [];
  const first = textArgument(args, "query", false, 1, settings.SEARCH_MAX_QUERY);
  if (first) list.push(first);
  const extra = args["queries"];
  if (Array.isArray(extra)) for (const [index, item] of extra.entries()) list.push(textArgument({ ["queries[" + index + "]"]: item }, "queries[" + index + "]", true, 1, settings.SEARCH_MAX_QUERY));
  const unique = [...new Set(list)];
  if (unique.length === 0) throw new ToolError("invalid_argument", "Wymagane jest pole query albo queries.");
  if (unique.length > settings.SEARCH_QUERIES_MAX) throw new ToolError("limit", "Zbyt wiele zapytań (" + unique.length + "); najwyżej " + settings.SEARCH_QUERIES_MAX + ".");
  return unique;
}

/** Operatory dopisywane do zapytania: `site:` dla pola site i `-site:` dla każdej domeny exclude_sites. */
function siteOperators(args: Args): string {
  const site = textArgument(args, "site", false, 1, 253);
  const operators = site ? ["site:" + domainOf(site, "site")] : [];
  const excluded = args["exclude_sites"];
  if (Array.isArray(excluded)) for (const item of excluded) operators.push("-site:" + domainOf(String(item), "exclude_sites"));
  return operators.join(" ");
}

/** Adres żądania do dostawcy: zapytanie `q`, region `kl` dla znanego języka i okres `df`. */
function requestAddress(sentQuery: string, lang: string, since: string, settings: WebSettings): string {
  const params = new URLSearchParams({ q: sentQuery });
  const lowered = lang.toLowerCase();
  const region = lang ? (FULL_REGIONS[lowered] ?? REGIONS[lowered.split("-")[0] ?? ""]) : undefined;
  if (region) params.set("kl", region);
  const period = PERIODS[since];
  if (period) params.set("df", period);
  const base = settings.SEARCH_URL.trim() || DEFAULT_SEARCH_URL;
  return base + (base.includes("?") ? "&" : "?") + params.toString();
}

interface SearchPlan {
  operators: string;
  lang: string;
  since: string;
  useCache: boolean;
}

interface QueryOutcome {
  rows: SearchHit[];
  cached: boolean;
  error: ToolError | undefined;
}

/** Wyniki zapytania z pamięci podręcznej sesji, o ile wpis jest młodszy niż termin ważności. */
function cachedRows(context: ToolContext, key: string, ttlS: number): SearchHit[] | undefined {
  try {
    const entry = JSON.parse(readFileSync(context.session.path(AREA, "search", key + ".json"), "utf-8")) as { at: number; rows: SearchHit[] };
    return context.clock.now() - entry.at <= ttlS * 1000 && Array.isArray(entry.rows) ? entry.rows : undefined;
  } catch {
    return undefined;
  }
}

/** Jedno żądanie do dostawcy: kontrola statusu, dekodowanie i parser wyników. */
async function providerRows(address: string, plan: SearchPlan, run: Run): Promise<SearchHit[]> {
  const settings = run.settings;
  const resp = await fetchUrl(address, { cfg: run.cfg, cacheMode: "bypass", clock: run.context.clock, signal: run.context.signal, ...(plan.lang ? { headers: { "Accept-Language": plan.lang } } : {}), ...(run.resolver ? { resolver: run.resolver } : {}) });
  const failure = httpError(resp);
  if (failure) throw failure;
  if (resp.status === 202) throw new ToolError("limit", "Dostawca wyszukiwania odmówił obsługi żądania (HTTP 202).", "Ponów zapytanie później.");
  const [html] = decodeBody(resp.body, resp.headers["content-type"] ?? "", "", settings.CHARSET_SNIFF_BYTES);
  const rows = parseResults(html, resp.url || address, settings.SEARCH_MAX_SNIPPET);
  if (rows.length === 0 && !html.includes("no-results") && !html.includes("No results"))
    throw new ToolError("network", "W odpowiedzi dostawcy nie rozpoznano wyników.", "Układ strony mógł się zmienić; użyj Fetch z adresem wyszukiwarki.");
  return rows;
}

/** Wyniki jednego zapytania: z pamięci podręcznej sesji albo od dostawcy; błąd wraca w wyniku. */
async function searchOnce(query: string, plan: SearchPlan, run: Run): Promise<QueryOutcome> {
  const sent = (plan.operators + " " + query).trim();
  const address = requestAddress(sent, plan.lang, plan.since, run.settings);
  const key = createHash("sha256").update(address + "\0" + plan.lang).digest("hex").slice(0, 40);
  const stored = plan.useCache && run.settings.SEARCH_CACHE_TTL_S > 0 ? cachedRows(run.context, key, run.settings.SEARCH_CACHE_TTL_S) : undefined;
  if (stored) return { rows: stored, cached: true, error: undefined };
  try {
    const rows = await providerRows(address, plan, run);
    if (run.settings.SEARCH_CACHE_TTL_S > 0) run.context.session.write(AREA + "/search/" + key + ".json", JSON.stringify({ at: run.context.clock.now(), rows }));
    return { rows, cached: false, error: undefined };
  } catch (failure) {
    const error = asToolError(failure);
    if (error instanceof ToolError) return { rows: [], cached: false, error };
    throw error;
  }
}

/** Scala wyniki zapytań naprzemiennie (pierwsze pozycje każdego zapytania najpierw), bez powtórzeń adresów. */
function mergeRows(lists: SearchHit[][], limit: number): SearchHit[] {
  const merged: SearchHit[] = [];
  const seen = new Set<string>();
  const longest = Math.max(0, ...lists.map((list) => list.length));
  for (let position = 0; position < longest && merged.length < limit; position++)
    for (const list of lists) {
      const row = list[position];
      if (row === undefined || seen.has(row.url) || merged.length >= limit) continue;
      seen.add(row.url);
      merged.push(row);
    }
  return merged;
}

/** Treść pierwszych wyników: akapity najtrafniejsze dla zapytania (bez trafień pierwszy akapit strony), po jednym udziale znaków na stronę. */
async function topContents(rows: SearchHit[], count: number, query: string, run: Run, share: number): Promise<string[]> {
  const options: RenderOptions = { resultFormat: "markdown", mainOnly: true, links: "none", images: "drop", section: "", find: "", findContext: 0, jsonPath: "", linksFilter: "", sameHost: false, outlineAbove: undefined, query, queryLimit: FETCH_TOP_PARAGRAPHS, charset: "", table: 0, queryFallback: 1 };
  const request = { method: "GET", options, headers: undefined, timeoutS: undefined, follow: true, cacheMode: "use", retries: undefined };
  let finished = 0;
  return parallel(rows.slice(0, count), run.settings.FETCH_BATCH_WORKERS, async (row, index) => {
    try {
      const [, output] = await fetchOne(row.url, request, run, false);
      return output.text === "0" ? "" : sharedBody(output, share, run.context, "-" + (index + 1));
    } catch (failure) {
      if (failure instanceof ToolError) return "   (" + errorText(failure) + ")";
      throw failure;
    } finally {
      run.context.emit("pobrano " + ++finished + "/" + count + " wyników");
    }
  });
}

/**
 * Tekst wyniku: `N. tytuł — adres` z numeracją od `first` + 1, pod nim treść pobranej strony albo
 * fragment; `brief` pomija fragmenty.
 */
function resultsText(rows: SearchHit[], contents: string[], first = 0, brief = false): string {
  if (rows.length === 0) return "Brak wyników.";
  return rows.map((row, index) => {
    const content = contents[index] ?? "";
    const snippet = row.snippet && !brief ? "   " + row.snippet : "";
    const detail = content && !content.startsWith("   (") ? content : [snippet, content].filter((line) => line).join("\n");
    return first + index + 1 + ". " + row.title + " — " + shortAddress(row.url) + (detail ? "\n" + detail : "");
  }).join("\n");
}

/** Pola wywołania po kontroli: zapytania, limit, pozycja początkowa, liczba pobieranych stron i plan. */
interface SearchInput {
  queries: string[];
  limit: number;
  start: number;
  fetchTop: number;
  plan: SearchPlan;
  shape: Shape;
}

function searchInput(args: Args, settings: WebSettings): SearchInput {
  const queries = queryList(args, settings);
  const limit = integerArgument(args, "limit", settings.SEARCH_DEFAULT_LIMIT, 1, settings.SEARCH_MAX_LIMIT);
  const lang = textArgument(args, "lang", false, 1, 10);
  if (lang && !LANG_PATTERN.test(lang)) throw new ToolError("invalid_argument", "Pole lang musi być kodem języka, np. pl albo en-US.");
  const plan: SearchPlan = { operators: siteOperators(args), lang, since: choiceArgument(args, "since", ["", ...Object.keys(PERIODS)], ""), useCache: choiceArgument(args, "cache", ["use", "bypass"], "use") === "use" };
  return { queries, limit, start: integerArgument(args, "cursor", 0, 0, 10 ** 6), fetchTop: integerArgument(args, "fetch_top", 0, 0, settings.SEARCH_FETCH_TOP_MAX), plan, shape: resultShape(args) };
}

/** Strona wyników od pozycji `start` oraz liczba wyników pozostałych za nią. */
function pageOf(all: SearchHit[], start: number, limit: number): { rows: SearchHit[]; rest: number } {
  if (start > 0 && start >= all.length) throw new ToolError("invalid_argument", "Pole cursor wykracza poza wyniki (" + all.length + ").", "Pomiń cursor, aby zacząć od pierwszego wyniku.");
  const rows = all.slice(start, start + limit);
  return { rows, rest: all.length - start - rows.length };
}

/** Wiersze poprzedzające wyniki: etag (poza quiet) i dane dostawcy (verbose). */
function searchHead(shape: Shape, etag: string, provider: string, cached: string): string {
  if (shape.verbosity === "quiet") return "";
  return "@ etag=" + etag + "\n" + (shape.verbosity === "verbose" ? "dostawca: " + provider + " · z pamięci podręcznej: " + cached + "\n" : "");
}

async function searchHandler(args: Args, context: ToolContext, deps: WebDeps): Promise<ToolResult> {
  const settings = readWebSettings(context.env);
  if (!settings.SEARCH_ENABLED) throw new ToolError("disabled", "Wyszukiwanie w sieci jest wyłączone przez Operatora.");
  const input = searchInput(args, settings);
  const { queries, shape } = input;
  const run: Run = { settings, cfg: fetchConfig(settings, cacheDirectory(context)), context, resolver: deps.resolver };
  await requireNetwork(context, SEARCH, args, queries.join(" | "));
  const outcomes = await parallel(queries, SEARCH_WORKERS, (query) => searchOnce(query, input.plan, run));
  const failed = outcomes.filter((outcome) => outcome.error !== undefined);
  if (failed.length === outcomes.length) throw failed[0]!.error!;
  const { rows, rest } = pageOf(mergeRows(outcomes.map((outcome) => outcome.rows), Number.MAX_SAFE_INTEGER), input.start, input.limit);
  const share = Math.max(settings.FETCH_SHARE_MIN_CHARS, Math.floor(resultLimit(args, context) / (input.fetchTop + 1)));
  const contents = input.fetchTop > 0 ? await topContents(rows, Math.min(input.fetchTop, rows.length), queries.join(" "), run, share) : [];
  const lines = outcomes.flatMap((outcome, index) => (outcome.error ? [queries[index] + ": " + errorText(outcome.error)] : []));
  lines.push(resultsText(rows, contents, input.start, shape.verbosity === "quiet"));
  const next = String(input.start + rows.length);
  if (rest > 0) lines.push("+" + rest + ": cursor=" + next);
  const body = lines.join("\n");
  const etag = etagOf(body, settings.ETAG_LENGTH);
  const provider = hostOf(settings.SEARCH_URL);
  const cached = outcomes.filter((outcome) => outcome.cached).length;
  const data = { queries, count: rows.length, results: rows, provider, cached, etag, ...(rest > 0 ? { next_cursor: next } : {}) };
  const view = webView(SEARCH, queries.join(" | "), "wyniki: " + rows.length + " · " + provider);
  if (textArgument(args, "unchanged_since") === etag) return shaped(shape, "= " + etag, { ...data, unchanged: true }, { view });
  return shaped(shape, searchHead(shape, etag, provider, cached + "/" + outcomes.length) + body, data, { view });
}

function searchProperties(settings: WebSettings): Record<string, JsonSchemaProperty> {
  const domain: JsonSchemaProperty = { type: "string", minLength: 1, maxLength: 253 };
  return {
    query: { type: "string", description: "Zapytanie wyszukiwarki (do " + settings.SEARCH_MAX_QUERY + " znaków). Domyślnie brak (wymagane, gdy queries jest pominięte)." },
    queries: { type: "array", items: { type: "string", minLength: 1 }, maxItems: settings.SEARCH_QUERIES_MAX, description: "Kilka zapytań w jednym wywołaniu (razem z query najwyżej " + settings.SEARCH_QUERIES_MAX + "); wyniki scalone bez powtórzonych adresów. Domyślnie brak." },
    limit: { type: "integer", minimum: 1, maximum: settings.SEARCH_MAX_LIMIT, description: "Największa liczba wyników (1–" + settings.SEARCH_MAX_LIMIT + "). Domyślnie " + settings.SEARCH_DEFAULT_LIMIT + "." },
    site: { type: "string", description: "Domena, do której zawęża się wyszukiwanie (example.org). Domyślnie cała sieć." },
    exclude_sites: { type: "array", items: domain, maxItems: 10, description: "Domeny pomijane w wynikach. Domyślnie brak." },
    since: { type: "string", enum: Object.keys(PERIODS), description: "Największy wiek wyników: day, week, month albo year. Domyślnie bez ograniczenia." },
    lang: { type: "string", description: "Język wyników jako kod (pl, en, en-US). Domyślnie ustawienie dostawcy." },
    fetch_top: { type: "integer", minimum: 0, maximum: settings.SEARCH_FETCH_TOP_MAX, description: "Liczba pierwszych wyników, których treść jest pobierana i wstawiana pod tytułem (akapity najtrafniejsze dla zapytania). Domyślnie 0." },
    cache: { type: "string", enum: ["use", "bypass"], description: "Pamięć podręczna wyników w sesji: use albo bypass (nowe wyszukiwanie). Domyślnie use." },
    unchanged_since: { type: "string", description: "Etag poprzedniego wyniku; zgodny daje wynik bez treści. Domyślnie brak." },
    cursor: { type: "string", pattern: "^[0-9]+$", description: "Wartość cursor z ostatniego wiersza poprzedniego wyniku; zwraca kolejne wyniki tych samych zapytań (z pamięci podręcznej sesji). Domyślnie brak." },
    ...SHARED_PROPERTIES,
  };
}

/** Definicja narzędzia `SearchWeb`; wartości domyślne w opisach pochodzą z ustawień środowiska zależności. */
function searchTool(deps: WebDeps = {}): ToolDefinition {
  return {
    name: SEARCH,
    title: "Wyszukiwanie w sieci",
    description: SEARCH_DESCRIPTION,
    inputSchema: { type: "object", properties: searchProperties(readWebSettings(deps.env ?? {})), additionalProperties: false },
    sideEffects: "network",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    run: (input, context) => searchHandler(input, context, deps),
  };
}

export { SEARCH, searchTool, parseResults, resolveTarget, requestAddress, mergeRows, resultsText };
export type { SearchHit };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
