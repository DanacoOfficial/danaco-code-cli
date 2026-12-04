// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: web/fetch (program web narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzie pobierania adresów, które sprowadza zasoby
//   spod adresów http oraz https i renderuje ich treść w wielu postaciach wynikowych, w
//   tym w trybie równoległego pobrania wielu adresów w jednym wyniku.
// Zależności: klasa błędu oraz typy z sektora współdzielonego narzędzi natywnych, a także
//   moduły `args`, `config`, `http`, `render`, `runtime`, `single` i `url` programu web.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ToolError, errorText } from "../core/index.ts";
import type { EnvSource, JsonSchemaProperty, ToolContext, ToolDefinition, ToolResult } from "../core/index.ts";
import { booleanArgument, choiceArgument, integerArgument, numberArgument, textArgument } from "./args.ts";
import type { Args } from "./args.ts";
import { fetchConfig, readWebSettings } from "./config.ts";
import type { FetchConfig, WebSettings } from "./config.ts";
import { CACHE_MODES } from "./http.ts";
import type { WebResponse } from "./http.ts";
import { RESULT_FORMATS } from "./render.ts";
import type { RenderOptions, Rendered, ResultFormat } from "./render.ts";
import { AREA, SHARED_PROPERTIES, cacheDirectory, cutText, etagOf, requireNetwork, resultLimit, resultShape, shaped, shortAddress, webView, withScheme } from "./runtime.ts";
import type { Shape } from "./runtime.ts";
import { fetchOne } from "./single.ts";
import type { FetchRequest, Run } from "./single.ts";
import type { Resolver } from "./url.ts";

/** Nazwa narzędzia pobierania stron. */
const FETCH = "Fetch";

/** Znaki wiersza etag odejmowane od limitu przy wyznaczaniu progu zarysu. */
const ETAG_LINE_CHARS = 20;
/** Znaki nagłówka adresu i wiersza ścieżki odejmowane od udziału adresu we wsadzie. */
const SHARE_OVERHEAD_CHARS = 60;

const FETCH_DESCRIPTION = `Pobiera strony lub dane spod adresów http/https i zwraca treść właściwą jako markdown, tekst, nagłówki HTTP, odnośniki, tabele albo metadane.

# Instrukcje
- query wybiera akapity najtrafniejsze dla zapytania zamiast całej strony; odpowiedź na konkretne pytanie mieści się wtedy w limicie znaków.
- Strona dłuższa niż limit wraca jako zarys: sekcje z liczbą znaków, początek treści i ścieżka pliku z pełną treścią; dalszy odczyt przez section, query albo find (bez sieci, z pamięci podręcznej sesji).
- urls pobiera kilka adresów równolegle w jednym wyniku; limit znaków dzieli się między adresy, a query, section i find działają na każdym.
- Informację bez treści zwracają result_format=headers, result_format=meta i method=HEAD; result_format=tables zwraca tabele HTML jako markdown, table wybiera jedną.
- Adres bez schematu dostaje https://. Adresy prywatne, lokalne i metadane chmury są zablokowane; host jest sprawdzany po rozwiązaniu nazwy i po każdym przekierowaniu.
- Pierwszy wiersz (@ etag=…) zawiera etag; unchanged_since o tej wartości zwraca wynik bez treści, gdy strona się nie zmieniła.
- Pliki binarne (obrazy, PDF, archiwa) nie są pobierane; dla nich działają tylko result_format=headers i meta.
- headers przyjmuje tylko Accept, Accept-Language, Cache-Control, If-None-Match, If-Modified-Since, Range, Referer i User-Agent.

NIE należy używać do plików lokalnych; służy do tego Read. NIE należy obchodzić blokady adresów ani przesyłać haseł i tokenów w headers.

Przykład: url "docs.example.org/install", query "wymagania systemowe".`;

/** Zależności definicji: środowisko schematu wejścia oraz funkcja rozwiązująca nazwy (zaślepka w testach). */
interface WebDeps {
  env?: EnvSource;
  resolver?: Resolver;
}

function stringField(description: string): JsonSchemaProperty {
  return { type: "string", description };
}

function fetchProperties(settings: WebSettings): Record<string, JsonSchemaProperty> {
  return {
    url: stringField("Adres http lub https do pobrania; adres bez schematu dostaje https://. Domyślnie brak (wymagany, gdy urls jest pominięte)."),
    urls: { type: "array", items: { type: "string", minLength: 1 }, maxItems: settings.FETCH_BATCH_MAX, description: "Adresy pobierane równolegle w jednym wyniku (razem z url najwyżej " + settings.FETCH_BATCH_MAX + "); limit znaków dzieli się między adresy. Domyślnie brak." },
    query: stringField("Zapytanie tekstowe; wynik zawiera tylko najtrafniejsze akapity strony z nagłówkami ich sekcji. Domyślnie brak."),
    query_limit: { type: "integer", minimum: 1, maximum: 20, description: "Liczba akapitów wybieranych przez query. Domyślnie " + settings.QUERY_LIMIT + "." },
    method: { type: "string", enum: ["GET", "HEAD"], description: "Metoda: GET albo HEAD (HEAD wymaga result_format headers lub meta). Domyślnie GET." },
    result_format: { type: "string", enum: [...RESULT_FORMATS], description: "Postać wyniku: markdown, text, raw, headers, links, headings, meta albo tables. Domyślnie markdown (headers dla HEAD)." },
    table: { type: "integer", minimum: 1, description: "Numer tabeli (od 1) przy result_format=tables. Domyślnie wszystkie." },
    main_only: { type: "boolean", description: "Zwraca tylko treść główną: bez nawigacji, stopek, banerów zgody, bloków powiązanych i skryptów. Domyślnie " + settings.FETCH_MAIN_ONLY + "." },
    links: { type: "string", enum: ["inline", "list", "none"], description: "Odnośniki: inline (w tekście; przy query jako przypisy numerowane), list (przypisy) albo none (usunięte). Domyślnie " + settings.FETCH_LINKS + "." },
    images: { type: "string", enum: ["drop", "alt"], description: "Obrazy: drop (pominięte) albo alt (tekst alternatywny). Domyślnie " + settings.FETCH_IMAGES + "." },
    section: stringField("Tekst nagłówka sekcji do zwrócenia; reszta strony jest pomijana. Domyślnie cała strona."),
    find: stringField("Wyrażenie regularne (do " + settings.FIND_MAX_LENGTH + " znaków); wynik zawiera tylko pasujące akapity z kontekstem. Domyślnie brak."),
    find_context: { type: "integer", minimum: 0, maximum: 10, description: "Liczba akapitów kontekstu wokół trafienia find. Domyślnie 1." },
    json_path: stringField("Wycinek treści JSON (items[0].name albo data[*].id). Domyślnie cała treść."),
    outline_first: { type: "boolean", description: "true zawsze zwraca zarys strony, false zawsze treść. Domyślnie zarys tylko wtedy, gdy treść przekracza limit znaków." },
    offset: { type: "integer", minimum: 0, description: "Początek fragmentu wyniku w znakach; dalszy ciąg treści uciętej limitem. Domyślnie 0." },
    timeout_s: { type: "number", minimum: 1, maximum: 300, description: "Limit czasu pobrania jednego adresu w sekundach. Domyślnie " + settings.FETCH_TIMEOUT_S + "." },
    follow_redirects: { type: "boolean", description: "Podąża za przekierowaniami z ponowną kontrolą hosta. Domyślnie true." },
    cache: { type: "string", enum: [...CACHE_MODES], description: "Pamięć podręczna sesji: use, revalidate (zawsze warunkowe GET), bypass albo only (bez sieci; bez wpisu błąd not_found). Domyślnie use." },
    retries: { type: "integer", minimum: 0, maximum: 5, description: "Liczba ponowień po błędzie sieci, 429 i 5xx. Domyślnie " + settings.FETCH_RETRIES + "." },
    links_filter: stringField("Wyrażenie regularne zawężające odnośniki przy result_format=links. Domyślnie brak."),
    same_host: { type: "boolean", description: "Przy result_format=links zwraca tylko odnośniki do tego samego hosta. Domyślnie false." },
    charset: stringField("Wymuszone kodowanie znaków treści (iso-8859-2). Domyślnie wykrywane."),
    headers: { type: "object", additionalProperties: true, description: "Dodatkowe nagłówki żądania {nazwa: wartość} z listy dozwolonej. Domyślnie brak." },
    unchanged_since: stringField("Etag poprzedniego wyniku; zgodny daje wynik bez treści. Domyślnie brak."),
    ...SHARED_PROPERTIES,
  };
}

/** Adresy wywołania z pól url i urls: ze schematem, bez powtórzeń, w granicach limitu wsadu. */
function addressList(args: Args, settings: WebSettings): string[] {
  const list: string[] = [];
  const first = textArgument(args, "url", false, 1, settings.URL_MAX_LENGTH);
  if (first) list.push(withScheme(first));
  const extra = args["urls"];
  if (extra !== undefined && extra !== null) {
    if (!Array.isArray(extra) || !extra.every((item) => typeof item === "string" && item.trim())) throw new ToolError("invalid_argument", "Pole urls musi być listą niepustych adresów.");
    for (const item of extra as string[]) list.push(withScheme(item));
  }
  const unique = [...new Set(list)];
  if (unique.length === 0) throw new ToolError("invalid_argument", "Wymagane jest pole url albo urls.", 'Podaj adres, np. url="https://example.org/".');
  if (unique.length > settings.FETCH_BATCH_MAX) throw new ToolError("limit", "Zbyt wiele adresów (" + unique.length + "); najwyżej " + settings.FETCH_BATCH_MAX + ".");
  return unique;
}

/** Metoda i postać wyniku; HEAD dopuszcza wyłącznie headers i meta. */
function fetchMode(args: Args): [string, ResultFormat] {
  const method = choiceArgument(args, "method", ["GET", "HEAD"], "GET");
  const fmt = choiceArgument(args, "result_format", RESULT_FORMATS, method === "HEAD" ? "headers" : "markdown") as ResultFormat;
  if (method === "HEAD" && fmt !== "headers" && fmt !== "meta") throw new ToolError("invalid_argument", "Metoda HEAD nie zwraca treści.", 'Użyj result_format="headers" albo "meta".');
  return [method, fmt];
}

function tableArgument(args: Args, fmt: string): number {
  if (args["table"] === undefined || args["table"] === null) return 0;
  if (fmt !== "tables") throw new ToolError("invalid_argument", "Pole table wymaga result_format=tables.");
  return integerArgument(args, "table", 1, 1, 10 ** 6);
}

/** Próg zarysu: 0 wymusza zarys, `undefined` go wyłącza, inaczej udział znaków adresu. */
function outlineThreshold(args: Args, fmt: ResultFormat, share: number, offset: number): number | undefined {
  const explicit = booleanArgument(args, "outline_first", undefined);
  if (explicit === true) return 0;
  if (explicit === false || offset > 0 || (fmt !== "markdown" && fmt !== "text")) return undefined;
  return share;
}

function renderOptions(args: Args, fmt: ResultFormat, settings: WebSettings, outlineAbove: number | undefined): RenderOptions {
  return {
    resultFormat: fmt,
    mainOnly: booleanArgument(args, "main_only", undefined) ?? settings.FETCH_MAIN_ONLY,
    links: choiceArgument(args, "links", ["inline", "list", "none"], settings.FETCH_LINKS),
    images: choiceArgument(args, "images", ["drop", "alt"], settings.FETCH_IMAGES),
    section: textArgument(args, "section", false, 1, settings.FIND_MAX_LENGTH),
    find: textArgument(args, "find", false, 1, settings.FIND_MAX_LENGTH),
    findContext: integerArgument(args, "find_context", 1, 0, 10),
    jsonPath: textArgument(args, "json_path", false, 1, settings.FIND_MAX_LENGTH),
    linksFilter: textArgument(args, "links_filter", false, 1, settings.FIND_MAX_LENGTH),
    sameHost: booleanArgument(args, "same_host", false) ?? false,
    outlineAbove,
    query: textArgument(args, "query", false, 1, settings.SEARCH_MAX_QUERY),
    queryLimit: integerArgument(args, "query_limit", settings.QUERY_LIMIT, 1, 20),
    charset: textArgument(args, "charset", false, 1, 40),
    table: tableArgument(args, fmt),
  };
}

function fetchRequest(args: Args, cfg: FetchConfig, method: string, options: RenderOptions): FetchRequest {
  return {
    method,
    options,
    headers: args["headers"],
    timeoutS: "timeout_s" in args ? numberArgument(args, "timeout_s", cfg.timeoutS, 1, 300) : undefined,
    follow: booleanArgument(args, "follow_redirects", true) ?? true,
    cacheMode: choiceArgument(args, "cache", CACHE_MODES, "use"),
    retries: "retries" in args ? integerArgument(args, "retries", cfg.retries, 0, 5) : undefined,
  };
}

/** Zapisuje pełną treść strony w obszarze programu w katalogu sesji i zwraca ścieżkę bezwzględną. */
function storePage(context: ToolContext, suffix: string, text: string): string {
  return context.session.write(AREA + "/pages/" + context.call.id + suffix + ".md", text);
}

function responseData(resp: WebResponse, output: Rendered): Record<string, unknown> {
  const data: Record<string, unknown> = {
    http_status: resp.status,
    content_type: (resp.headers["content-type"] ?? "").split(";")[0]?.trim() ?? "",
    charset: output.charset,
    title: output.title,
    bytes: resp.body.length,
    redirects: resp.redirects.length,
    cache: resp.cache,
    truncated_download: resp.truncated,
    outlined: output.outlined,
    matches: output.matches,
  };
  if (resp.redirects.length > 0) data["final_url"] = resp.url;
  return data;
}

/** Wiersz danych odpowiedzi: status, typ treści, kodowanie, rozmiar, stan pamięci podręcznej, czas i adres końcowy. */
function responseLine(resp: WebResponse, charset: string): string {
  const parts = ["HTTP " + resp.status, (resp.headers["content-type"] ?? "").split(";")[0]?.trim() ?? "", charset, resp.body.length + " B", "cache " + resp.cache, resp.elapsedMs + " ms"];
  if (resp.redirects.length > 0) parts.push("→ " + resp.url);
  return parts.filter((part) => part).join(" · ");
}

/** Podgląd Operatora dla pobrania: adres, status, typ treści i rozmiar. */
function responseView(resp: WebResponse): Record<string, unknown> {
  const kind = (resp.headers["content-type"] ?? "").split(";")[0]?.trim() || "brak typu";
  return webView(FETCH, resp.url, "HTTP " + resp.status + " · " + kind + " · " + resp.body.length + " B", { status: resp.status, bytes: resp.body.length });
}

/** Wynik jednego adresu: etag, ostrzeżenie o uciętym pobraniu, treść od `offset` albo zarys ze ścieżką pełnej treści. */
function singleResult(args: Args, resp: WebResponse, output: Rendered, run: Run, offset: number, shape: Shape): ToolResult {
  const content = output.outlined ? output.full : output.text;
  const etag = etagOf(content, run.settings.ETAG_LENGTH);
  const data: Record<string, unknown> = { ...responseData(resp, output), size: content.length, offset, etag };
  const view = responseView(resp);
  if (textArgument(args, "unchanged_since") === etag) return shaped(shape, "= " + etag, { ...data, unchanged: true }, { view });
  if (offset > 0 && offset >= output.text.length) throw new ToolError("invalid_argument", "Pole offset wykracza poza wynik (" + output.text.length + " zn.).");
  const quiet = shape.verbosity === "quiet";
  const lines = quiet ? [] : ["@ etag=" + etag];
  if (shape.verbosity === "verbose") lines.push(responseLine(resp, output.charset));
  if (resp.truncated) lines.push("uwaga: pobrano tylko pierwsze " + resp.body.length + " B treści (limit Operatora)");
  lines.push(output.text.slice(offset));
  if (output.outlined) {
    const path = storePage(run.context, "", output.full);
    data["full_path"] = path;
    lines.push("pełna treść: " + path + (quiet ? "" : " · dalej: section, query albo find"));
  }
  return shaped(shape, lines.join("\n"), data, { view });
}

/** Uruchamia zadania równolegle z ograniczoną liczbą pracowników, zachowując kolejność wyników. */
async function parallel<T, R>(items: T[], workers: number, task: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await task(items[index]!, index);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(workers, items.length)) }, worker));
  return results;
}

interface PageOutcome {
  url: string;
  status: number;
  body: string;
  error: string;
  /** Dane odpowiedzi dopisywane do nagłówka adresu przy verbosity=verbose. */
  detail: string;
}

/**
 * Treść jednego adresu przycięta do udziału znaków; nadwyżka i treść zarysu trafiają do pliku sesji.
 * Dopisek ze ścieżką pliku mieści się w udziale, bo jego długość zależy od katalogu sesji, a nadwyżka wsadu ucięłaby ostatnie adresy;
 * zajmuje jednak najwyżej połowę udziału, żeby przy bardzo długim katalogu sesji z treści adresu coś zostało.
 */
function sharedBody(output: Rendered, share: number, context: ToolContext, suffix: string): string {
  const content = output.outlined ? output.full : output.text;
  if (!output.outlined && output.text.length <= share) return output.text;
  const path = storePage(context, suffix, content);
  const tail = "pełna treść: " + path + "]";
  const note = tail.length + ("\n[+" + output.text.length + " zn.; ").length;
  const kept = cutText(output.text, Math.max(share - note, Math.ceil(share / 2)));
  const omitted = output.text.length - kept.length;
  return kept + "\n[" + (omitted > 0 ? "+" + omitted + " zn.; " : "") + tail;
}

/** Pobranie wielu adresów: równolegle, z podziałem limitu znaków i błędami zgłaszanymi przy adresie. */
async function batchResult(args: Args, urls: string[], request: FetchRequest, run: Run, share: number, shape: Shape): Promise<ToolResult> {
  let finished = 0;
  const outcomes = await parallel(urls, run.settings.FETCH_BATCH_WORKERS, async (address, index): Promise<PageOutcome> => {
    try {
      const [resp, output] = await fetchOne(address, request, run, false);
      return { url: address, status: resp.status, body: sharedBody(output, share, run.context, "-" + (index + 1)), error: "", detail: responseLine(resp, output.charset) };
    } catch (failure) {
      if (failure instanceof ToolError) return { url: address, status: 0, body: errorText(failure), error: failure.code, detail: "" };
      throw failure;
    } finally {
      run.context.emit("pobrano " + ++finished + "/" + urls.length + " adresów");
    }
  });
  const verbose = shape.verbosity === "verbose";
  const body = outcomes.map((outcome) => "=== " + shortAddress(outcome.url) + (verbose && outcome.detail ? " · " + outcome.detail : "") + "\n" + outcome.body).join("\n\n");
  const etag = etagOf(outcomes.map((outcome) => outcome.url + "\n" + outcome.body).join("\n\n"), run.settings.ETAG_LENGTH);
  const results = outcomes.map((outcome) => ({ url: outcome.url, http_status: outcome.status, ...(outcome.error ? { error: outcome.error } : {}) }));
  const failed = outcomes.filter((outcome) => outcome.error !== "").length;
  const view = webView(FETCH, urls.join(" "), "pobrano " + (outcomes.length - failed) + " z " + outcomes.length + " adresów", { state: failed === outcomes.length ? "error" : "ok" });
  const data = { results, count: results.length, etag };
  if (textArgument(args, "unchanged_since") === etag) return shaped(shape, "= " + etag, { ...data, unchanged: true }, { view });
  return shaped(shape, (shape.verbosity === "quiet" ? "" : "@ etag=" + etag + "\n") + body, data, { view, isError: failed === outcomes.length });
}

async function fetchHandler(args: Args, context: ToolContext, deps: WebDeps): Promise<ToolResult> {
  const settings = readWebSettings(context.env);
  const urls = addressList(args, settings);
  const [method, fmt] = fetchMode(args);
  const cfg = fetchConfig(settings, cacheDirectory(context));
  const offset = integerArgument(args, "offset", 0, 0, 10 ** 9);
  const limit = resultLimit(args, context);
  const share = urls.length === 1 ? Math.max(0, limit - ETAG_LINE_CHARS) : Math.max(settings.FETCH_SHARE_MIN_CHARS, Math.floor(limit / urls.length) - SHARE_OVERHEAD_CHARS);
  const request = fetchRequest(args, cfg, method, renderOptions(args, fmt, settings, outlineThreshold(args, fmt, share, offset)));
  const shape = resultShape(args);
  const run: Run = { settings, cfg, context, resolver: deps.resolver };
  await requireNetwork(context, FETCH, args, urls.join(" "));
  if (urls.length > 1) return batchResult(args, urls, request, run, share, shape);
  const [resp, output] = await fetchOne(urls[0]!, request, run, true);
  return singleResult(args, resp, output, run, offset, shape);
}

/** Definicja narzędzia `Fetch`; wartości domyślne w opisach pochodzą z ustawień środowiska zależności. */
function fetchTool(deps: WebDeps = {}): ToolDefinition {
  return {
    name: FETCH,
    title: "Pobranie stron",
    description: FETCH_DESCRIPTION,
    inputSchema: { type: "object", properties: fetchProperties(readWebSettings(deps.env ?? {})), additionalProperties: false },
    sideEffects: "network",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    run: (input, context) => fetchHandler(input, context, deps),
  };
}

export { FETCH, fetchTool, parallel, sharedBody };
export type { WebDeps };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
