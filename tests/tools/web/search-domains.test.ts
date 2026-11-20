// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy pól allowed_domains i blocked_domains narzędzia SearchWeb: filtrowanie wyników po domenie
// i poddomenie, walidacja list domen oraz pomocnicze dopasowanie hosta.

import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { ToolRegistry } from "../../../src/tools/tool.ts";
import type { PermissionDecision } from "../../../src/tools/tool.ts";
import { SEARCH, filterByDomains, hostMatchesDomain, searchTool } from "../../../src/tools/web/search.ts";
import type { SearchHit } from "../../../src/tools/web/search.ts";
import { TestEnv, TestServer, testContext } from "./helpers.ts";

const server = new TestServer();
let env: TestEnv;

beforeAll(async () => { await server.start(); });
afterAll(async () => { await server.stop(); });
beforeEach(() => {
  server.hits.length = 0;
  env = new TestEnv({ DANACO_TOOLS_WEB_SEARCH_URL: "" });
  env.set("DANACO_TOOLS_WEB_SEARCH_URL", server.base + "/search/duckduckgo-html.html");
});
afterEach(() => env.cleanup());

async function search(args: Record<string, unknown>, decision: PermissionDecision = { behavior: "allow" }): Promise<{ ok: boolean; hosts: string[]; code: string }> {
  const registry = new ToolRegistry();
  registry.register(searchTool({ env: env.env }));
  const result = await registry.call(SEARCH, args, testContext(env, decision));
  if (!result.ok) return { ok: false, hosts: [], code: result.error.code };
  const rows = ((result.value.data ?? {}) as Record<string, unknown>)["results"] as SearchHit[];
  return { ok: true, hosts: rows.map((row) => new URL(row.url).hostname), code: "" };
}

test("allowed_domains keeps only matching domains and their subdomains", async () => {
  expect((await search({ query: "x", allowed_domains: ["example.org", "example.net"] })).hosts).toEqual(["example.org", "example.net"]);
  expect((await search({ query: "x", allowed_domains: ["python.org"] })).hosts).toEqual(["docs.python.org"]);
});

test("blocked_domains drops matching domains", async () => {
  expect((await search({ query: "x", blocked_domains: ["docs.python.org"] })).hosts).toEqual(["example.org", "example.net"]);
  expect((await search({ query: "x", blocked_domains: ["example.org", "example.net"] })).hosts).toEqual(["docs.python.org"]);
});

test("allowed_domains and blocked_domains combine, and both default to no filter", async () => {
  expect((await search({ query: "x", allowed_domains: ["example.org", "example.net"], blocked_domains: ["example.net"] })).hosts).toEqual(["example.org"]);
  expect((await search({ query: "x" })).hosts).toEqual(["docs.python.org", "example.org", "example.net"]);
});

test("invalid domain lists are rejected without a request", async () => {
  for (const args of [{ query: "x", allowed_domains: ["a b"] }, { query: "x", blocked_domains: "example.org" }, { query: "x", allowed_domains: [5] }]) {
    expect((await search(args)).ok, JSON.stringify(args)).toBe(false);
  }
});

test("the SearchWeb schema declares allowed_domains and blocked_domains as string arrays", () => {
  const properties = searchTool({ env: env.env }).inputSchema.properties;
  expect(properties["allowed_domains"]?.type).toBe("array");
  expect(properties["blocked_domains"]?.items?.type).toBe("string");
});

test("hostMatchesDomain and filterByDomains match exact hosts and subdomains", () => {
  expect(hostMatchesDomain("docs.python.org", "python.org")).toBe(true);
  expect(hostMatchesDomain("evil-python.org", "python.org")).toBe(false);
  const rows: SearchHit[] = [{ title: "a", url: "https://a.test/", snippet: "" }, { title: "b", url: "https://b.test/", snippet: "" }];
  expect(filterByDomains(rows, ["a.test"], []).map((row) => row.url)).toEqual(["https://a.test/"]);
  expect(filterByDomains(rows, [], []).length).toBe(2);
});
