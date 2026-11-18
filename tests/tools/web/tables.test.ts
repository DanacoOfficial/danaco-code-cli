// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy postaci wyniku tables. Sprawdzają tabele markdown, scalanie komórek, limity komórek,
// filtr sekcji i komunikaty dla stron bez tabel.

import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { ToolRegistry } from "../../../src/tools/tool.ts";
import type { ToolResult } from "../../../src/tools/tool.ts";
import { fetchTool } from "../../../src/tools/web/fetch.ts";
import { renderResponse } from "../../../src/tools/web/render.ts";
import type { WebResponse } from "../../../src/tools/web/http.ts";
import { renderLimits } from "../../../src/tools/web/runtime.ts";
import { readWebSettings } from "../../../src/tools/web/config.ts";
import { LONG_CELL, TestEnv, TestServer, testContext } from "./helpers.ts";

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

/** Wywołuje narzędzie przez rejestr ze środowiskiem testu i zwraca wynik dla asercji. */
async function call(args: Record<string, unknown>): Promise<{ ok: boolean; text: string; code: string; data: Record<string, unknown> }> {
  const registry = new ToolRegistry();
  registry.register(fetchTool({ env: env.env }));
  const result = await registry.call("Fetch", args, testContext(env));
  if (result.ok) return { ok: true, text: result.value.text ?? "", code: "", data: (result.value as ToolResult).data as Record<string, unknown> };
  return { ok: false, text: "ERR " + result.error.code + ": " + result.error.message, code: result.error.code, data: {} };
}

/** Tekst wyniku bez pierwszego wiersza `@ etag=…`. */
function body(text: string): string {
  return text.replace(/^@ etag=[0-9a-f]+\n/, "");
}

/** Pobiera stronę z tabelami w postaci tables. */
const tables = (args: Record<string, unknown> = {}) => call({ url: server.base + "/tables.html", result_format: "tables", ...args });

test("tables format renders main-content tables with numbers, section headings, header rows, escaped pipes and cut cells", async () => {
  const result = await tables();
  expect(result.ok).toBe(true);
  expect(result.text).toMatch(/^@ etag=[0-9a-f]+\n/);
  const text = body(result.text);
  expect(text).toContain("## Table 1 — Cennik\n\n| Plan | Cena | Okres |\n|---|---|---|\n| Mały | 10 zł | a\\|b |");
  expect(text).toContain("## Table 2 — Cennik\n\n| col. 1 | col. 2 |\n|---|---|\n| Połączone | Połączone |\n| a | b |");
  expect(text).not.toContain("Menu");
  expect(text).not.toContain("Table 3");
  expect(text).toContain("x".repeat(200) + "…");
  expect(text).not.toContain("x".repeat(201));
  expect(LONG_CELL.length).toBe(300);
});

test("main_only=false includes the navigation table as a third table", async () => {
  const text = body((await tables({ main_only: false })).text);
  expect(text).toContain("## Table 3");
  expect(text).not.toContain("## Table 4");
  expect(text).toContain("| Menu | Start |");
});

test("table selects a single table and reports not_found or invalid_argument for wrong usage", async () => {
  const text = body((await tables({ table: 2 })).text);
  expect(text.startsWith("## Table 2")).toBe(true);
  expect(text).not.toContain("Plan");
  const missing = await tables({ table: 9 });
  expect(missing.ok).toBe(false);
  expect(missing.text).toContain("ERR not_found: table 9; the page has 2 tables");
  const wrong = await call({ url: server.base + "/tables.html", table: 1 });
  expect(wrong.ok).toBe(false);
  expect(wrong.text).toContain("table requires result_format=tables");
});

test("a page without tables yields OK 0 tables", async () => {
  const result = await call({ url: server.base + "/no-tables.html", result_format: "tables" });
  expect(result.ok).toBe(true);
  expect(body(result.text)).toBe("OK 0 tables");
});

test("tables output is paginated with offset and honors unchanged_since", async () => {
  const first = await tables({ max_bytes: 300 });
  expect(first.ok).toBe(true);
  expect(first.text).toMatch(/…\[\+\d+L, offset=\d+/);
  const offset = Number(/offset=(\d+)/.exec(first.text)?.[1]);
  const rest = body((await tables({ max_bytes: 5000, offset })).text);
  expect(rest).toContain("Table 2");
  const etag = String((await tables()).data["etag"]);
  expect((await tables({ unchanged_since: etag })).text).toBe("= " + etag);
});

test("section and find apply to table blocks", async () => {
  expect(body((await tables({ section: "Table 2" })).text).startsWith("## Table 2")).toBe(true);
  expect(body((await tables({ find: "Połączone", find_context: 0 })).text)).toContain("Połączone");
  expect(body((await tables({ find: "nic-takiego" })).text)).toBe("0");
});

test("markdown format is unchanged by the tables feature and tables need HTML", async () => {
  const text = body((await call({ url: server.base + "/tables.html", result_format: "markdown" })).text);
  expect(text).toContain("| --- | --- | --- |");
  expect(text).not.toContain("## Table");
  const json = await call({ url: server.base + "/json", result_format: "tables" });
  expect(json.ok).toBe(false);
  expect(json.text).toContain("ERR invalid_argument");
});

test("the schema lists tables in result_format and table as an integer from 1 with a default", () => {
  const properties = fetchTool({ env: env.env }).inputSchema.properties;
  expect(properties["result_format"]?.enum).toContain("tables");
  expect([properties["table"]?.type, properties["table"]?.minimum]).toEqual(["integer", 1]);
  expect(properties["table"]?.description).toContain("Default");
});

/** Renderuje podany HTML w postaci tables bez pobierania. */
function renderTables(html: string): string {
  const resp: WebResponse = { status: 200, reason: "OK", url: "http://x/", headers: { "content-type": "text/html" }, rawHeaders: [], body: new Uint8Array(Buffer.from(html)), truncated: false, redirects: [], cache: "miss", elapsedMs: 0, version: "1.1" };
  return renderResponse(resp, { resultFormat: "tables", mainOnly: false, links: "inline", images: "alt", section: "", find: "", findContext: 1, jsonPath: "", linksFilter: "", sameHost: false, outlineFirst: false, outlineThreshold: 0, charset: "", table: 0 }, renderLimits(readWebSettings(env.env))).text;
}

test("a nested table is flattened into the cell text and a th row becomes the header", () => {
  expect(renderTables("<table><tr><th>A</th><th>B</th></tr><tr><td><table><tr><td>x</td><td>y</td></tr></table></td><td>z</td></tr></table>")).toBe("## Table 1\n\n| A | B |\n|---|---|\n| x y | z |");
});

test("short rows are padded, the section heading is cut to 80 characters and colspan is capped", () => {
  const text = renderTables(`<h2>${"N".repeat(100)}</h2><table><tr><td>1</td><td>2</td><td>3</td></tr><tr><td>4</td></tr></table>`);
  expect(text.startsWith("## Table 1 — " + "N".repeat(79) + "…\n")).toBe(true);
  expect(text).toContain("| col. 1 | col. 2 | col. 3 |");
  expect(text.endsWith("| 4 |  |  |")).toBe(true);
  const wide = renderTables('<table><tr><td colspan="500">w</td></tr></table>');
  expect(wide.split("\n")[2]?.split("|").length).toBe(102);
});

test("a table without rows is skipped and a heading anchor marker is removed", () => {
  expect(renderTables("<table></table>")).toBe("OK 0 tables");
  expect(renderTables("<h3>Dane ¶</h3><table><tr><td>a</td><td>b</td></tr></table>")).toContain("## Table 1 — Dane\n");
});
