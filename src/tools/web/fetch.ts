// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Narzędzie `Fetch`: schemat wejścia z wartościami domyślnymi z ustawień, odczyt pól wywołania,
// stronicowanie i linie sterujące wyniku, etag i `unchanged_since` oraz wynik z widokiem, danymi
// i tekstem zapasowym. Pobranie i wsad wykonują moduły single i batch.

import { ToolError } from "../tool.ts";
import type { JsonSchemaProperty, ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import { keyValue, log, markdown, panel, viewModel } from "../../view/index.ts";
import type { ViewNode } from "../../view/index.ts";
import type { EnvSource } from "../../config/index.ts";
import { booleanArgument, choiceArgument, integerArgument, numberArgument, textArgument } from "./args.ts";
import type { Args } from "./args.ts";
import { batch } from "./batch.ts";
import { fetchConfig, overflowDir, readWebSettings } from "./config.ts";
import type { FetchConfig, WebSettings } from "./config.ts";
import { CACHE_MODES } from "./http.ts";
import type { WebResponse } from "./http.ts";
import { mask } from "./mask.ts";
import { RESULT_FORMATS } from "./render.ts";
import type { RenderOptions, Rendered, ResultFormat } from "./render.ts";
import { asToolError, etagOf, requireNetwork, storeOverflow } from "./runtime.ts";
import { paginate } from "./select.ts";
import type { Page } from "./select.ts";
import { FETCH, fetchOne, progressMessage } from "./single.ts";
import type { FetchRequest, Run } from "./single.ts";
import type { Resolver } from "./url.ts";

/** Opis narzędzia dla modelu: pierwsze zdanie krótkie, dalej instrukcje i przykład. */
const FETCH_DESCRIPTION = `Fetches a page or data from an http/https address and returns the content as markdown, text, HTTP headers, links or metadata.

# Instructions
- The result is the page content itself, without a model summary; a long page is read with offset and max_bytes.
- Information without content comes from result_format=headers, result_format=meta and method=HEAD.
- result_format=tables returns HTML tables as markdown tables with a number and section heading; table selects one of them.
- Private, local and cloud metadata addresses are blocked; the host is checked again after every redirect.
- Fetching the same address again uses the cache (ETag, If-Modified-Since); cache=bypass forces a download.
- The first line of the result (@ etag=…) carries the etag; unchanged_since with that etag returns no content when the page has not changed.
- Binary files (images, PDF, archives) are not downloaded; for them only result_format=headers and meta work.
- headers accepts only Accept, Accept-Language, Cache-Control, If-None-Match, If-Modified-Since, Range, Referer and User-Agent.

Do NOT use for local files; Read serves that purpose. Do NOT work around the address block or send passwords and tokens in headers.

Example: url "https://example.org/", result_format "markdown", section "Installation".`;

/**
 * Zależności definicji narzędzia: środowisko, z którego powstaje schemat wejścia, oraz resolver
 * nazw podmieniany w testach. Wywołanie czyta ustawienia wyłącznie ze środowiska kontekstu.
 */
interface FetchDeps {
  env?: EnvSource;
  resolver?: Resolver;
  extract?: FetchExtractor;
}

/** Ekstrakcja treści strony przez model wg instrukcji `prompt`; wstrzykiwana przez integratora. */
type FetchExtractor = (request: { prompt: string; url: string; content: string; title: string }) => Promise<string>;

/** Największa strona: limit wyniku rdzenia pomniejszony o miejsce na linię sterującą. */
function pageLimit(settings: WebSettings): number {
  return Math.max(settings.FETCH_PAGE_MIN_BYTES, Math.min(settings.FETCH_PAGE_MAX_BYTES, settings.RESULT_MAX_CHARS - settings.FETCH_PAGE_MARGIN));
}

/** Domyślny rozmiar strony, nie większy niż limit strony. */
function pageDefault(settings: WebSettings): number {
  return Math.min(pageLimit(settings), settings.FETCH_PAGE_BYTES);
}

/** Pole tekstowe schematu z opisem. */
function stringField(description: string): JsonSchemaProperty {
  return { type: "string", description };
}

/**
 * Właściwości schematu `Fetch`; wartości domyślne w opisach pochodzą z ustawień, `urls` tylko
 * przy FETCH_BATCH.
 */
function fetchProperties(settings: WebSettings): Record<string, JsonSchemaProperty> {
  const props: Record<string, JsonSchemaProperty> = {
    url: stringField("Http or https address to fetch. Default: none (required)."),
    method: { type: "string", enum: ["GET", "HEAD"], description: "Method: GET or HEAD (HEAD requires result_format headers or meta; default headers). Default: GET." },
    result_format: { type: "string", enum: [...RESULT_FORMATS], description: "Result: markdown/text/raw/headers/links/headings/meta/tables. Default: markdown." },
    table: { type: "integer", minimum: 1, description: "Table number (from 1) with result_format=tables. Default: all tables." },
    main_only: { type: "boolean", description: "Returns only the main content, without navigation, footers and scripts. Default: " + settings.FETCH_MAIN_ONLY + "." },
    links: { type: "string", enum: ["inline", "list", "none"], description: "Links: inline (in text), list (footnotes) or none (removed). Default: " + settings.FETCH_LINKS + "." },
    images: { type: "string", enum: ["drop", "alt"], description: "Images: drop (omitted) or alt (alternative text). Default: " + settings.FETCH_IMAGES + "." },
    section: stringField("Heading text of the section to return; the rest of the page is skipped. Default: whole page."),
    find: stringField("Regular expression (up to " + settings.FIND_MAX_LENGTH + " characters); the result contains only matching paragraphs with context. Default: none."),
    find_context: { type: "integer", minimum: 0, maximum: 10, description: "Number of context paragraphs around a find match. Default: 1." },
    json_path: stringField("Slice of JSON content (items[0].name or data[*].id). Default: whole content."),
    outline_first: { type: "boolean", description: "Returns an outline with headings instead of the page content. Default: false." },
    max_bytes: { type: "integer", minimum: settings.FETCH_PAGE_MIN_BYTES, maximum: pageLimit(settings), description: "Largest result fragment in UTF-8 bytes; the rest is returned by a call with offset. Default: " + pageDefault(settings) + "." },
    offset: { type: "integer", minimum: 0, description: "Start of the result fragment in UTF-8 bytes. Default: 0." },
    timeout_s: { type: "number", minimum: 1, maximum: 300, description: "Download timeout in seconds. Default: " + settings.FETCH_TIMEOUT_S + "." },
    follow_redirects: { type: "boolean", description: "Follows redirects with a renewed host check. Default: true." },
    cache: { type: "string", enum: [...CACHE_MODES], description: "Cache: use, revalidate (always conditional GET), bypass or only (no network; without an entry error not_found). Default: use." },
    retries: { type: "integer", minimum: 0, maximum: 5, description: "Number of retries after a network error, 429 and 5xx. Default: " + settings.FETCH_RETRIES + "." },
    links_filter: stringField("Regular expression narrowing links with result_format=links. Default: none."),
    same_host: { type: "boolean", description: "With result_format=links returns only links to the same host. Default: false." },
    charset: stringField("Forced character encoding of the content (iso-8859-2). Default: detected."),
    headers: { type: "object", additionalProperties: true, description: "Additional request headers {name: value} from the allowed list. Default: none." },
    unchanged_since: stringField("Etag of the previous result; when it matches, the result has no content. Default: none."),
    prompt: stringField("Instruction describing what to extract from the page; when an extractor is configured the result is the model extraction, otherwise the page content. Default: none."),
  };
  if (settings.FETCH_BATCH) props["urls"] = { type: "array", items: { type: "string" }, description: "Additional addresses fetched in parallel together with url, in one result. Default: none." };
  return props;
}

/** Numer tabeli z pola `table` (0 = wszystkie); pole wymaga result_format=tables. */
function tableArgument(args: Args, fmt: string): number {
  if (args["table"] === undefined || args["table"] === null) return 0;
  if (fmt !== "tables") throw new ToolError("invalid_argument", "table requires result_format=tables");
  return integerArgument(args, "table", 1, 1, 10 ** 6);
}

/** Metoda, postać wyniku i tryb treści głównej; HEAD dopuszcza wyłącznie headers i meta. */
function fetchMode(args: Args, settings: WebSettings): [string, ResultFormat, boolean] {
  const method = choiceArgument(args, "method", ["GET", "HEAD"], "GET");
  const fmt = choiceArgument(args, "result_format", RESULT_FORMATS, method === "HEAD" ? "headers" : "markdown") as ResultFormat;
  if (method === "HEAD" && fmt !== "headers" && fmt !== "meta") throw new ToolError("invalid_argument", "Method HEAD has no content.", 'Use result_format="headers" or "meta".');
  const mainOnly = booleanArgument(args, "main_only", undefined) ?? settings.FETCH_MAIN_ONLY;
  return [method, fmt, mainOnly];
}

/** Opcje renderowania z pól wywołania i ustawień. */
function renderOptions(args: Args, fmt: ResultFormat, mainOnly: boolean, settings: WebSettings): RenderOptions {
  return {
    resultFormat: fmt,
    mainOnly,
    links: choiceArgument(args, "links", ["inline", "list", "none"], settings.FETCH_LINKS),
    images: choiceArgument(args, "images", ["drop", "alt"], settings.FETCH_IMAGES),
    section: textArgument(args, "section", false, 1, settings.FIND_MAX_LENGTH),
    find: textArgument(args, "find", false, 1, settings.FIND_MAX_LENGTH),
    findContext: integerArgument(args, "find_context", 1, 0, 10),
    jsonPath: textArgument(args, "json_path", false, 1, settings.FIND_MAX_LENGTH),
    linksFilter: textArgument(args, "links_filter", false, 1, settings.FIND_MAX_LENGTH),
    sameHost: booleanArgument(args, "same_host", false) ?? false,
    outlineFirst: booleanArgument(args, "outline_first", false) ?? false,
    outlineThreshold: settings.FETCH_OUTLINE_THRESHOLD,
    charset: textArgument(args, "charset", false, 1, 40),
    table: tableArgument(args, fmt),
  };
}

/**
 * Parametry pobrania z pól wywołania: opcje renderowania, limity czasu i prób, przekierowania,
 * pamięć podręczna.
 */
function fetchRequest(args: Args, cfg: FetchConfig, settings: WebSettings, mode: [string, ResultFormat, boolean]): FetchRequest {
  const [method, fmt, mainOnly] = mode;
  return {
    method,
    options: renderOptions(args, fmt, mainOnly, settings),
    headers: args["headers"],
    timeoutS: "timeout_s" in args ? numberArgument(args, "timeout_s", cfg.timeoutS, 1, 300) : undefined,
    follow: booleanArgument(args, "follow_redirects", true) ?? true,
    cacheMode: choiceArgument(args, "cache", CACHE_MODES, "use"),
    retries: "retries" in args ? integerArgument(args, "retries", cfg.retries, 0, 5) : undefined,
  };
}

/** Węzeł widoku dla postaci wyniku: markdown dla treści, log dla wierszy, pary dla meta. */
function contentView(fmt: ResultFormat, text: string, title: string): ViewNode {
  const node = panel(title || FETCH);
  if (fmt === "meta") {
    const entries = text.split("\n").filter((line) => line.includes(": ")).map((line) => {
      const at = line.indexOf(": ");
      return { key: line.slice(0, at), value: line.slice(at + 2) };
    });
    return { ...node, children: [keyValue(entries)] };
  }
  if (fmt === "headers" || fmt === "raw" || fmt === "links" || fmt === "headings") return { ...node, children: [log(text.split("\n"))] };
  return { ...node, children: [markdown(text)] };
}

/** Stronicuje tekst; błąd zakresu offset wraca jako błąd narzędzia invalid_argument. */
function paginateOrFail(text: string, offset: number, maxBytes: number): Page {
  try {
    return paginate(text, offset, maxBytes);
  } catch (failure) {
    throw asToolError(failure);
  }
}

/** Wynik pobrania pojedynczego adresu: stronicowanie, linie sterujące, dane i widok. */
function singleResult(url: string, args: Args, resp: WebResponse, output: Rendered, fmt: ResultFormat, run: Run, maxBytes: number, offset: number): ToolResult {
  const settings = run.settings;
  const fullText = fmt === "headers" || fmt === "raw" ? mask(output.text) : output.text;
  const page = paginateOrFail(fullText, offset, maxBytes);
  const control: string[] = [];
  if (page.nextOffset) {
    const overflowPath = offset === 0 ? storeOverflow(overflowDir(settings, run.context.env), "web", fullText, run.context.clock.now()) : "";
    control.push("…[+" + page.omitted + "L, offset=" + page.nextOffset + (overflowPath ? ", file=" + overflowPath : "") + "]");
  }
  if (resp.truncated) control.push("warn: only the first " + resp.body.length + " B of the body were downloaded (limit DANACO_TOOLS_WEB_FETCH_MAX_BYTES)");
  const etag = etagOf(fullText, settings.ETAG_LENGTH);
  const unchangedSince = typeof args["unchanged_since"] === "string" ? args["unchanged_since"].trim() : "";
  const data: Record<string, unknown> = {
    http_status: resp.status,
    content_type: (resp.headers["content-type"] ?? "").split(";")[0]?.trim() ?? "",
    charset: output.charset,
    title: output.title,
    bytes: resp.body.length,
    size: page.total,
    offset,
    next_offset: page.nextOffset,
    redirects: resp.redirects.length,
    cache: resp.cache,
    truncated_download: resp.truncated,
    outlined: output.outlined,
    matches: output.matches,
    etag,
  };
  if (resp.redirects.length > 0) data["final_url"] = resp.url;
  if (typeof args["prompt"] === "string" && args["prompt"].trim() !== "") data["prompt"] = args["prompt"].trim();
  if (unchangedSince && unchangedSince === etag) {
    data["unchanged"] = true;
    return { view: viewModel(panel(FETCH, "unchanged: " + etag)), data, text: "= " + etag };
  }
  const text = ["@ etag=" + etag, page.chunk, ...control].join("\n");
  const content = contentView(fmt, page.chunk, output.title);
  const view = viewModel({ ...content, children: [...(content.children ?? []), ...(control.length > 0 ? [log(control)] : [])] }, { source: FETCH + " " + url, createdAtMs: run.context.clock.now() });
  return { view, data, text };
}

/** Wynik ekstrakcji treści strony przez model wg instrukcji `prompt`; zwraca tylko wyciąg. */
async function extractionResult(url: string, prompt: string, resp: WebResponse, output: Rendered, run: Run, extract: FetchExtractor): Promise<ToolResult> {
  const extracted = await extract({ prompt, url, content: output.text, title: output.title });
  const data = {
    url,
    prompt,
    http_status: resp.status,
    content_type: (resp.headers["content-type"] ?? "").split(";")[0]?.trim() ?? "",
    title: output.title,
    extracted,
  };
  const view = viewModel({ ...panel(output.title || FETCH), children: [markdown(extracted)] }, { source: FETCH + " " + url, createdAtMs: run.context.clock.now() });
  return { view, data, text: extracted };
}

/** Obsługa `Fetch`: walidacja pól, kontrola uprawnień, pobranie pojedyncze albo wsadowe. */
async function fetchHandler(args: Args, context: ToolContext, deps: FetchDeps): Promise<ToolResult> {
  const env = context.env;
  const settings = readWebSettings(env);
  const url = textArgument(args, "url", true, 1, settings.URL_MAX_LENGTH);
  const mode = fetchMode(args, settings);
  const cfg = fetchConfig(settings, env);
  const maxBytes = integerArgument(args, "max_bytes", pageDefault(settings), settings.FETCH_PAGE_MIN_BYTES, pageLimit(settings));
  const offset = integerArgument(args, "offset", 0, 0, 10 ** 9);
  const request = fetchRequest(args, cfg, settings, mode);
  const run: Run = { settings, cfg, context, resolver: deps.resolver };
  await requireNetwork(context, FETCH, args, url);
  const extra = args["urls"];
  if (extra !== undefined && extra !== null) {
    if (!settings.FETCH_BATCH) throw new ToolError("disabled", "Batch fetching is disabled (DANACO_TOOLS_WEB_FETCH_BATCH=0).");
    return batch(url, extra, request, run, maxBytes);
  }
  const [resp, output] = await fetchOne(url, request, run, true);
  const prompt = textArgument(args, "prompt", false, 1, settings.FIND_MAX_LENGTH);
  if (prompt !== "" && deps.extract !== undefined) return extractionResult(url, prompt, resp, output, run, deps.extract);
  return singleResult(url, args, resp, output, mode[1], run, maxBytes, offset);
}

/**
 * Definicja narzędzia `Fetch`; schemat odzwierciedla ustawienia środowiska z zależności, a bez
 * niego wartości domyślne grupy.
 */
function fetchTool(deps: FetchDeps = {}): ToolDefinition {
  const settings = readWebSettings(deps.env ?? {});
  return {
    name: FETCH,
    title: "Fetch a page",
    description: FETCH_DESCRIPTION,
    inputSchema: { type: "object", properties: fetchProperties(settings), required: ["url"], additionalProperties: false },
    sideEffects: "network",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    run: (input, context) => fetchHandler(input, context, deps),
  };
}

export { FETCH, FETCH_DESCRIPTION, fetchTool, fetchProperties, pageLimit, pageDefault, progressMessage };
export type { FetchDeps, FetchExtractor };
