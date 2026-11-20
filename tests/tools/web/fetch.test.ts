// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy narzędzia Fetch. Sprawdzają schemat, bramkę uprawnień, pamięć podręczną, stronicowanie,
// nadwyżkę wyniku, tryb wsadowy, blokady adresów, podgląd i mapowanie błędów HTTP.

import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { readFileSync, statSync } from "node:fs";
import { ToolRegistry } from "../../../src/tools/tool.ts";
import type { PermissionDecision, ToolResult } from "../../../src/tools/tool.ts";
import { FETCH, fetchTool, pageDefault, pageLimit, progressMessage } from "../../../src/tools/web/fetch.ts";
import { WEB_TOOLS, registerWeb, webTools } from "../../../src/tools/web/index.ts";
import { readWebSettings } from "../../../src/tools/web/config.ts";
import { BIG_BODY, TestEnv, TestServer, previewEvents, testContext } from "./helpers.ts";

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
  env = new TestEnv();
});
afterEach(() => env.cleanup());

/** Wynik wywołania narzędzia w postaci wygodnej dla asercji. */
interface Outcome {
  ok: boolean;
  text: string;
  code: string;
  data: Record<string, unknown>;
  result?: ToolResult;
}

/** Wywołuje narzędzie przez rejestr ze środowiskiem testu i zwraca wynik dla asercji. */
async function call(args: Record<string, unknown>, decision: PermissionDecision = { behavior: "allow" }, context = testContext(env, decision)): Promise<Outcome> {
  const registry = new ToolRegistry();
  registry.register(fetchTool({ env: env.env }));
  const result = await registry.call(FETCH, args, context);
  if (result.ok) return { ok: true, text: result.value.text ?? "", code: "", data: (result.value.data ?? {}) as Record<string, unknown>, result: result.value };
  return { ok: false, text: "ERR " + result.error.code + ": " + result.error.message, code: result.error.code, data: {} };
}

/** Pobiera ścieżkę serwera testowego narzędziem Fetch. */
const fetch = (path: string, args: Record<string, unknown> = {}) => call({ url: server.base + path, ...args });

/** Tekst wyniku bez pierwszego wiersza `@ etag=…`. */
function body(text: string): string {
  return text.replace(/^@ etag=[0-9a-f]+\n/, "");
}

test("the web subsystem exposes Fetch and SearchWeb and SEARCH_ENABLED=0 removes SearchWeb", () => {
  expect(WEB_TOOLS.map((tool) => tool.name)).toEqual(["Fetch", "SearchWeb"]);
  expect(webTools({ env: { DANACO_TOOLS_WEB_SEARCH_ENABLED: "0" } }).map((tool) => tool.name)).toEqual(["Fetch"]);
  expect(webTools({ env: { DANACO_TOOLS_WEB_SEARCH_ENABLED: "false" } }).map((tool) => tool.name)).toEqual(["Fetch"]);
  expect(webTools({ env: { DANACO_TOOLS_WEB_SEARCH_ENABLED: "1" } }).map((tool) => tool.name)).toEqual(["Fetch", "SearchWeb"]);
  const registry = new ToolRegistry();
  expect(registerWeb(registry, { env: env.env })).toBe(2);
  expect(registry.names()).toEqual(["Fetch", "SearchWeb"]);
});

test("the Fetch schema requires url, forbids unknown fields, lists result formats in order and documents defaults", () => {
  const tool = fetchTool({ env: env.env });
  const schema = tool.inputSchema;
  expect(schema.required).toEqual(["url"]);
  expect(schema.additionalProperties).toBe(false);
  for (const field of ["url", "method", "result_format", "main_only", "section", "find", "json_path", "max_bytes", "offset", "follow_redirects", "cache", "headers", "unchanged_since"]) expect(field in schema.properties, field).toBe(true);
  expect(schema.properties["result_format"]?.enum).toEqual(["markdown", "text", "raw", "headers", "links", "headings", "meta", "tables"]);
  expect("urls" in schema.properties).toBe(false);
  expect(tool.annotations?.readOnlyHint).toBe(true);
  expect(tool.sideEffects).toBe("network");
  expect(tool.description).toContain("# Instructions");
  expect(tool.description.length).toBeLessThanOrEqual(2000);
  expect(tool.description.split("\n", 1)[0]!.length).toBeLessThanOrEqual(160);
  for (const [field, definition] of Object.entries(schema.properties)) {
    expect(definition.description, field).toMatch(/^[A-Z].*[.)]$/);
    if (field !== "url") expect(definition.description, field).toContain("Default");
  }
});

test("defaults in field descriptions and page limits follow the settings", () => {
  const custom = fetchTool({ env: { ...env.env, DANACO_TOOLS_WEB_FETCH_PAGE_BYTES: "5000", DANACO_TOOLS_WEB_FETCH_RETRIES: "3" } });
  expect(custom.inputSchema.properties["max_bytes"]?.description).toContain("Default: 5000.");
  expect(custom.inputSchema.properties["retries"]?.description).toContain("Default: 3.");
  const settings = readWebSettings(env.env);
  expect(pageLimit(settings)).toBe(9700);
  expect(pageDefault(settings)).toBe(9500);
  expect(pageLimit(readWebSettings({ DANACO_TOOLS_WEB_RESULT_MAX_CHARS: "1000" }))).toBe(700);
  expect(pageLimit(readWebSettings({ DANACO_TOOLS_WEB_RESULT_MAX_CHARS: "100" }))).toBe(200);
});

test("the urls field appears only with FETCH_BATCH and batch calls are refused with disabled when it is off", async () => {
  expect("urls" in fetchTool({ env: { ...env.env, DANACO_TOOLS_WEB_FETCH_BATCH: "1" } }).inputSchema.properties).toBe(true);
  const result = await fetch("/article", { urls: [server.base + "/json"] });
  expect(result.ok).toBe(false);
  expect(result.code).toBe("invalid_argument");
  env.set("DANACO_TOOLS_WEB_FETCH_BATCH", "0");
  const schemaless = new ToolRegistry();
  schemaless.register({ ...fetchTool({ env: { ...env.env, DANACO_TOOLS_WEB_FETCH_BATCH: "1" } }), run: fetchTool({ env: env.env }).run });
  const disabled = await schemaless.call(FETCH, { url: server.base + "/article", urls: [server.base + "/json"] }, testContext(env));
  expect(!disabled.ok && disabled.error.code).toBe("disabled");
  expect(!disabled.ok && disabled.error.message).toBe("Batch fetching is disabled (DANACO_TOOLS_WEB_FETCH_BATCH=0).");
});

test("a markdown result starts with the etag line, carries structured data and omits a url field", async () => {
  const result = await fetch("/article");
  expect(result.ok).toBe(true);
  expect(result.text).toMatch(/^@ etag=[0-9a-f]{12}\n/);
  expect(body(result.text).startsWith("# Główny tytuł")).toBe(true);
  expect(result.text).not.toContain("Stopka firmy");
  expect([result.data["http_status"], result.data["content_type"], result.data["charset"], result.data["title"]]).toEqual([200, "text/html", "utf-8", "Tytuł strony"]);
  expect(result.data["etag"]).toBeTruthy();
  expect("url" in result.data).toBe(false);
  expect("final_url" in result.data).toBe(false);
  expect(result.result?.view.root.kind).toBe("panel");
  expect(result.result?.view.root.children?.[0]?.kind).toBe("markdown");
  expect(result.result?.view.meta?.source).toBe(FETCH + " " + server.base + "/article");
});

test("unchanged_since equal to the etag returns the marker line without content", async () => {
  const etag = String((await fetch("/article")).data["etag"]);
  const result = await fetch("/article", { unchanged_since: etag });
  expect(result.text).toBe("= " + etag);
  expect(result.data["unchanged"]).toBe(true);
  const changed = await fetch("/article", { unchanged_since: "deadbeef" });
  expect(body(changed.text).startsWith("# Główny tytuł")).toBe(true);
});

test("the cache state is reported in data and a repeated fetch does not hit the server", async () => {
  await fetch("/etag");
  expect((await fetch("/etag")).data["cache"]).toBe("hit");
  expect(server.hits.length).toBe(1);
  expect((await fetch("/etag", { cache: "bypass" })).data["cache"]).toBe("bypass");
});

test("the overflow file lands in the shared results directory under TMPDIR when no override is set", async () => {
  env.set("DANACO_TOOLS_WEB_OVERFLOW_DIR", "");
  const first = await fetch("/long", { max_bytes: 600, result_format: "text" });
  const file = first.text.split("\n").pop()!.split("file=")[1]!.replace(/\]$/, "");
  expect(file.startsWith(env.root + "/danaco-tools-results/web-")).toBe(true);
  expect(file).toMatch(/web-\d{8}-\d{6}-[0-9a-f]{6}\.txt$/);
});

test("pagination with offset carries a control line with the next offset and an overflow file holding the full text", async () => {
  const first = await fetch("/long", { max_bytes: 600, result_format: "text" });
  const lines = first.text.split("\n");
  const nextOffset = Number(first.data["next_offset"]);
  expect(nextOffset).toBeGreaterThan(0);
  expect(lines[lines.length - 1]).toMatch(new RegExp(`^…\\[\\+\\d+L, offset=${nextOffset}, file=\\S+\\]$`));
  const file = lines[lines.length - 1]!.split("file=")[1]!.replace(/\]$/, "");
  expect(readFileSync(file, "utf-8")).toContain("Akapit numer 399");
  expect(statSync(file).mode & 0o077).toBe(0);
  const second = await fetch("/long", { max_bytes: 600, result_format: "text", offset: nextOffset });
  expect(body(second.text).split("\n")[0]).not.toBe(body(first.text).split("\n")[0]);
  expect(second.data["offset"]).toBe(nextOffset);
  expect(second.text.split("\n").pop()).toMatch(/^…\[\+\d+L, offset=\d+\]$/);
  expect(first.result?.view.root.children?.some((node) => node.kind === "log")).toBe(true);
});

test("max_bytes above the page limit is rejected and the default page fits within the result limit", async () => {
  const rejected = await fetch("/long", { max_bytes: 20000 });
  expect(rejected.text).toMatch(/^ERR invalid_argument: /);
  const result = await fetch("/long", { result_format: "text" });
  expect(result.text.length).toBeLessThanOrEqual(10000);
  expect(Number(result.data["next_offset"])).toBeGreaterThan(0);
  expect(Number(result.data["size"])).toBeGreaterThan(10000);
  const tooSmall = await fetch("/long", { max_bytes: 100 });
  expect(tooSmall.code).toBe("invalid_argument");
  const beyond = await fetch("/article", { offset: 10 ** 8 });
  expect(beyond.code).toBe("invalid_argument");
});

test("HTTP statuses map to tool error codes and headers format still returns the status line for 404", async () => {
  const expectations: Record<number, string> = { 404: "not_found", 410: "not_found", 429: "limit", 503: "limit", 504: "timeout", 500: "network", 502: "network", 418: "invalid_argument", 401: "permission", 403: "permission" };
  for (const [status, code] of Object.entries(expectations)) {
    const result = await fetch(`/status/${status}`);
    expect(result.ok, status).toBe(false);
    expect(result.text, status).toMatch(new RegExp(`^ERR ${code}: HTTP ${status}`));
  }
  const headers = await fetch("/status/404", { result_format: "headers" });
  expect(headers.ok).toBe(true);
  expect(body(headers.text).startsWith("HTTP/1.1 404")).toBe(true);
  const meta = await fetch("/status/404", { result_format: "meta" });
  expect(meta.ok).toBe(true);
  expect(body(meta.text)).toContain("status: 404");
});

test("blocked addresses return ssrf_blocked without any request and without echoing the address", async () => {
  env.set("DANACO_TOOLS_WEB_LOCAL_ALLOWED", "0");
  const result = await fetch("/article");
  expect(result.ok).toBe(false);
  expect(result.text).toMatch(/^ERR ssrf_blocked: /);
  expect(server.hits).toEqual([]);
  expect(result.text).not.toContain(server.base);
  for (const url of ["http://169.254.169.254/latest/meta-data/", "http://[::1]/", "http://10.0.0.1/", "http://0x7f.1/"]) expect((await call({ url })).text, url).toMatch(/^ERR ssrf_blocked: /);
});

test("HOSTS_DENIED blocks by network and by host name", async () => {
  env.set("DANACO_TOOLS_WEB_HOSTS_DENIED", "127.0.0.0/8");
  expect((await fetch("/article")).text).toMatch(/^ERR ssrf_blocked: /);
  env.set("DANACO_TOOLS_WEB_HOSTS_DENIED", "::1/128, example.org");
  expect((await call({ url: "http://[::1]:9/" })).text).toMatch(/^ERR ssrf_blocked: /);
  expect((await call({ url: "http://sub.example.org/" })).text).toMatch(/^ERR ssrf_blocked: The host is on the denied list/);
});

test("HEAD defaults to headers and rejects content formats", async () => {
  const result = await fetch("/article", { method: "HEAD" });
  expect(body(result.text).startsWith("HTTP/1.1 200")).toBe(true);
  expect(server.hits[0]?.[0]).toBe("HEAD");
  const rejected = await fetch("/article", { method: "HEAD", result_format: "markdown" });
  expect(rejected.text).toMatch(/^ERR invalid_argument: Method HEAD has no content\./);
});

test("json_path slices JSON, binary content is a binary error and redirects not followed return the location", async () => {
  expect(body((await fetch("/json", { json_path: "items[0].name" })).text)).toBe("a");
  expect((await fetch("/png")).text).toMatch(/^ERR binary: /);
  const redirect = await fetch("/redirect", { follow_redirects: false });
  expect(body(redirect.text)).toBe("302 /article");
  const followed = await fetch("/redirect");
  expect(followed.data["redirects"]).toBe(1);
  expect(followed.data["final_url"]).toBe(server.base + "/article");
});

test("set-cookie values are not exposed in the headers format and raw output is masked", async () => {
  expect((await fetch("/cookie", { result_format: "headers" })).text).not.toContain("abcdef123456");
  expect(body((await fetch("/cookie", { result_format: "headers", cache: "bypass" })).text)).toContain("set-cookie: session=[MASKED]");
});

test("invalid arguments are reported with their codes and unknown fields are rejected by the schema", async () => {
  const cases: Array<[Record<string, unknown>, string]> = [
    [{ url: "" }, "invalid_argument"],
    [{ url: "ftp://x/" }, "invalid_argument"],
    [{ url: server.base + "/", headers: { Authorization: "Bearer abc" } }, "invalid_argument"],
    [{ url: server.base + "/article", section: "brak takiej sekcji" }, "no_match"],
    [{ url: server.base + "/article", find_context: 11 }, "invalid_argument"],
    [{ url: server.base + "/article", retries: 6 }, "invalid_argument"],
    [{ url: server.base + "/article", timeout_s: 0.5 }, "invalid_argument"],
    [{ url: server.base + "/article", cache: "always" }, "invalid_argument"],
    [{ url: server.base + "/article", main_only: "maybe" }, "invalid_argument"],
    [{ url: server.base + "/article", links: "footnotes" }, "invalid_argument"],
  ];
  for (const [args, code] of cases) expect((await call(args)).text, JSON.stringify(args)).toMatch(new RegExp(`^ERR ${code}: `));
  const unknown = await call({ url: server.base + "/", not_a_field: "x" });
  expect(unknown.ok).toBe(false);
  expect(unknown.code).toBe("invalid_argument");
  expect(server.hits.filter((hit) => hit[1] === "/").length).toBe(0);
});

test("call-level overrides for timeout_s, retries and headers reach the transport", async () => {
  const headers = await fetch("/headers", { result_format: "raw", headers: { "Accept-Language": "pl" } });
  expect(JSON.parse(body(headers.text))["accept-language"]).toBe("pl");
  const flaky = await fetch("/flaky", { retries: 1, cache: "bypass" });
  expect(flaky.ok).toBe(true);
  const slow = await fetch("/slow", { timeout_s: 1 });
  expect(slow.text).toMatch(/^ERR network: /);
});

test("the truncated download warning appears when the body exceeds FETCH_MAX_BYTES", async () => {
  env.set("DANACO_TOOLS_WEB_FETCH_MAX_BYTES", "1000");
  const result = await fetch("/long", { result_format: "raw" });
  expect(result.ok).toBe(true);
  expect(result.text).toContain("warn: only the first 1000 B of the body were downloaded (limit DANACO_TOOLS_WEB_FETCH_MAX_BYTES)");
  expect(result.data["truncated_download"]).toBe(true);
});

test("batch fetching returns one block per address, maps per-address errors and limits the number of addresses", async () => {
  env.set("DANACO_TOOLS_WEB_FETCH_BATCH", "1");
  const result = await fetch("/etag", { urls: [server.base + "/json", server.base + "/status/404"], result_format: "text" });
  expect(result.ok).toBe(true);
  const text = body(result.text);
  expect(text).toContain(server.base + "/json\n");
  expect(text).toContain("ERR not_found");
  expect((result.data["results"] as Array<Record<string, unknown>>).map((row) => row["http_status"])).toEqual([200, 200, 0]);
  expect((result.data["results"] as Array<Record<string, unknown>>)[2]?.["error"]).toBe("not_found");
  expect(result.data["count"]).toBe(3);
  expect(result.result?.view.root.children?.[0]?.kind).toBe("table");
  const tooMany = await fetch("/etag", { urls: Array.from({ length: 8 }, (_, i) => server.base + `/json?${i}`) });
  expect(tooMany.text).toMatch(/^ERR limit: Too many addresses \(9\); at most 8\./);
  const bad = await fetch("/etag", { urls: ["", "x"] });
  expect(bad.code).toBe("invalid_argument");
  const paged = await fetch("/long", { urls: [server.base + "/long"], result_format: "text", max_bytes: 600 });
  expect(body(paged.text)).toContain("…[+");
  expect(body(paged.text)).not.toContain("offset=");
});

test("preview events are written for successful fetches, HTTP errors, blocked addresses, cached hits and batch addresses", async () => {
  await fetch("/article");
  let events = previewEvents(env.root);
  expect(events.length).toBe(1);
  expect([events[0]?.["kind"], events[0]?.["tool"], events[0]?.["state"], events[0]?.["target"], events[0]?.["status"], events[0]?.["family"]]).toEqual(["web", "Fetch", "ok", server.base + "/article", 200, "Fetch"]);
  expect(events[0]?.["summary"]).toBe(`HTTP 200 · text/html · ${events[0]?.["bytes"]} B`);
  await fetch("/status/404");
  events = previewEvents(env.root);
  expect([events[1]?.["state"], events[1]?.["status"]]).toEqual(["error", 404]);
  expect(String(events[1]?.["summary"]).startsWith("HTTP 404")).toBe(true);
  await fetch("/article", { result_format: "headers" });
  await fetch("/article", { method: "HEAD" });
  await fetch("/etag");
  await fetch("/etag");
  expect(previewEvents(env.root).length).toBe(6);
  env.set("DANACO_TOOLS_WEB_LOCAL_ALLOWED", "0");
  await fetch("/article");
  const blocked = previewEvents(env.root).pop()!;
  expect([blocked["state"], blocked["target"]]).toEqual(["error", server.base + "/article"]);
  expect("status" in blocked).toBe(false);
  expect("bytes" in blocked).toBe(false);
  env.set("DANACO_TOOLS_WEB_LOCAL_ALLOWED", "1");
  env.set("DANACO_TOOLS_WEB_FETCH_BATCH", "1");
  await fetch("/article", { urls: [server.base + "/json", server.base + "/status/404"] });
  const batch = previewEvents(env.root).slice(-3);
  expect(batch.map((event) => event["target"]).sort()).toEqual([server.base + "/article", server.base + "/json", server.base + "/status/404"].sort());
  expect(batch.map((event) => event["status"]).sort()).toEqual([200, 200, 404]);
});

test("a disabled preview writes nothing, a failing preview directory does not break the tool and the result does not depend on preview", async () => {
  env.set("DANACO_TOOLS_WEB_PREVIEW_ENABLED", "0");
  const without = await fetch("/article");
  expect(without.ok).toBe(true);
  expect(previewEvents(env.root)).toEqual([]);
  env.set("DANACO_TOOLS_WEB_PREVIEW_ENABLED", "1");
  const withPreview = await fetch("/article", { cache: "bypass" });
  expect(body(withPreview.text)).toBe(body(without.text));
  const broken = testContext(env);
  broken.session = { dir: "/proc/danaco-impossible/session", id: "x" };
  const result = await call({ url: server.base + "/article", cache: "bypass" }, { behavior: "allow" }, broken);
  expect(result.ok).toBe(true);
});

test("progress views are emitted above the byte threshold with monotonic values and retry messages", async () => {
  env.set("DANACO_TOOLS_WEB_FETCH_MAX_BYTES", "4000000");
  env.set("DANACO_TOOLS_WEB_PROGRESS_MIN_BYTES", "0");
  const context = testContext(env);
  const result = await call({ url: server.base + "/big.txt", result_format: "raw", cache: "bypass" }, { behavior: "allow" }, context);
  expect(result.ok).toBe(true);
  const nodes = context.emitted.map((view) => view.root).filter((node) => node.kind === "progress");
  expect(nodes.length).toBeGreaterThanOrEqual(1);
  const values = nodes.map((node) => (node.props as { value: number }).value);
  expect(values).toEqual([...new Set(values)].sort((a, b) => a - b));
  for (const node of nodes) expect((node.props as { label: string }).label).toMatch(/^fetching 127\.0\.0\.1 · .* MB/);
  expect((nodes[nodes.length - 1]!.props as { total?: number }).total).toBe(BIG_BODY.length);
  env.set("DANACO_TOOLS_WEB_PROGRESS_MIN_BYTES", "10000000");
  const quiet = testContext(env);
  await call({ url: server.base + "/big.txt", result_format: "raw", cache: "bypass" }, { behavior: "allow" }, quiet);
  expect(quiet.emitted.filter((view) => view.root.kind === "progress")).toEqual([]);
  env.set("DANACO_TOOLS_WEB_FETCH_RETRIES", "2");
  const retrying = testContext(env);
  await call({ url: server.base + "/flaky", cache: "bypass" }, { behavior: "allow" }, retrying);
  expect(retrying.emitted.map((view) => (view.root.props as { label?: string }).label)).toEqual(["retrying (2/3) after 503"]);
  expect(progressMessage("h", 1572864, undefined)).toBe("fetching h · 1.5 MB");
  expect(progressMessage("h", 1048576, 2097152)).toBe("fetching h · 1.0 MB of 2.0 MB");
});

test("the permission gate is asked for network access before any request and deny or ask stop the fetch", async () => {
  const context = testContext(env, { behavior: "deny", reason: "offline mode" });
  const denied = await call({ url: server.base + "/article" }, { behavior: "deny", reason: "offline mode" }, context);
  expect(denied.code).toBe("permission");
  expect(denied.text).toContain("offline mode");
  expect(server.hits).toEqual([]);
  expect(context.requests[0]).toMatchObject({ tool: "Fetch", sideEffects: "network", target: server.base + "/article" });
  const asked = await call({ url: server.base + "/article" }, { behavior: "ask" });
  expect(asked.code).toBe("permission");
  expect(server.hits).toEqual([]);
});
