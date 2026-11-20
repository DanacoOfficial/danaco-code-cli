// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy pól pierwowzoru narzędzi Fetch i SearchWeb: przekład na pola narzędzi natywnych, walidacja
// list domen oraz wywołanie przez sesję narzędzi natywnych z lokalnym dostawcą wyszukiwania.

import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Delivered } from "../../../src/tools/bridge/contract.ts";
import { fetchInput, searchInput } from "../../../src/tools/bridge/prototype-fields.ts";
import { NativeSessions } from "../../../src/tools/bridge/session.ts";
import { searchTool } from "../../../src/tools/native/web/search.ts";
import { createBuiltinRegistry, createToolContext, runBuiltinTool } from "../../../src/tools/registry.ts";
import type { ToolContext, ToolRegistry, ToolResult } from "../../../src/tools/tool.ts";

const RESULTS = `<!DOCTYPE html><html><body><div id="links" class="results">
<div class="result results_links web-result"><div class="links_main result__body">
<h2 class="result__title"><a rel="nofollow" class="result__a" href="https://example.org/artykul">Artykuł</a></h2>
<a class="result__snippet" href="https://example.org/artykul">Fragment wyniku.</a></div></div>
</div></body></html>`;

const queries: string[] = [];
let server: ReturnType<typeof Bun.serve> | undefined;
let dir = "";
let sessions = new NativeSessions();
let registry: ToolRegistry;
let delivered: Delivered[] = [];
let waiters: Array<() => void> = [];

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      queries.push(new URL(request.url).searchParams.get("q") ?? "");
      return new Response(RESULTS, { headers: { "content-type": "text/html; charset=utf-8" } });
    },
  });
});

afterAll(() => server?.stop(true));

function env(): Record<string, string> {
  return {
    PATH: process.env["PATH"] ?? "/usr/bin:/bin",
    HOME: dir,
    DANACO_TOOLS_WEB_LOCAL_ALLOWED: "true",
    DANACO_TOOLS_WEB_SEARCH_URL: `http://127.0.0.1:${server?.port ?? 0}/html/`,
  };
}

function context(): ToolContext {
  return createToolContext({
    env: env(),
    cwd: dir,
    signal: new AbortController().signal,
    session: { dir, id: "session-under-test" },
    emit: () => undefined,
    permission: async () => ({ behavior: "allow" }),
  });
}

async function call(name: string, input: Record<string, unknown>): Promise<ToolResult> {
  const result = await runBuiltinTool(registry, name, input, context());
  if (!result.ok) throw result.error;
  return result.value;
}

async function resultOf(id: string): Promise<Delivered> {
  for (;;) {
    const found = delivered.find((entry) => entry.event.type === "result" && entry.event.id === id);
    if (found !== undefined) return found;
    await new Promise<void>((resolve) => waiters.push(resolve));
  }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "danaco-prototype-fields-"));
  sessions = new NativeSessions();
  delivered = [];
  waiters = [];
  queries.length = 0;
  const built = createBuiltinRegistry(env(), sessions);
  if (!built.ok) throw built.error;
  registry = built.value;
  sessions.for(context()).subscribe((entry) => {
    delivered.push(entry);
    for (const waiter of waiters.splice(0, waiters.length)) waiter();
  });
});

afterEach(async () => {
  await sessions.shutdownAll("test finished");
  rmSync(dir, { recursive: true, force: true });
});

test("one allowed domain becomes site and blocked domains join exclude_sites", () => {
  expect(searchInput({ query: "x", allowed_domains: ["https://Example.org/path"] })).toEqual({ query: "x", site: "example.org" });
  expect(searchInput({ query: "x", blocked_domains: ["docs.python.org"], exclude_sites: ["a.test"] })).toEqual({ query: "x", exclude_sites: ["a.test", "docs.python.org"] });
});

test("several allowed domains give one query per domain with the site operator", () => {
  expect(searchInput({ query: "x", queries: ["y"], allowed_domains: ["example.org", "example.net"], blocked_domains: ["example.net"] })).toEqual({
    queries: ["x site:example.org", "x site:example.net", "y site:example.org", "y site:example.net"],
    exclude_sites: ["example.net"],
  });
});

test("an input without the prototype fields passes unchanged and empty lists add no filter", () => {
  const plain = { query: "x", site: "example.org" };
  expect(searchInput(plain)).toBe(plain);
  expect(searchInput({ query: "x", allowed_domains: [], blocked_domains: null })).toEqual({ query: "x" });
});

test("invalid domain lists and a site combined with allowed domains are rejected", () => {
  for (const input of [{ query: "x", allowed_domains: ["a b"] }, { query: "x", blocked_domains: "example.org" }, { query: "x", allowed_domains: [5] }, { query: "x", site: "a.test", allowed_domains: ["b.test"] }]) {
    expect(() => searchInput(input), JSON.stringify(input)).toThrow();
  }
});

test("Fetch takes prompt out of the native input and rejects a prompt that is not a string", () => {
  expect(fetchInput({ url: "https://example.org/", prompt: "  list the headings " })).toEqual({ input: { url: "https://example.org/" }, prompt: "list the headings" });
  expect(fetchInput({ url: "https://example.org/" })).toEqual({ input: { url: "https://example.org/" }, prompt: undefined });
  expect(() => fetchInput({ url: "https://example.org/", prompt: 5 })).toThrow("prompt");
});

test("the native SearchWeb schema declares site as a string and exclude_sites as a string array", () => {
  const properties = searchTool().inputSchema.properties ?? {};
  expect(properties["site"]?.type).toBe("string");
  expect(properties["exclude_sites"]?.type).toBe("array");
  expect(properties["exclude_sites"]?.items?.type).toBe("string");
});

test("SearchWeb with allowed and blocked domains sends the site operators to the provider and delivers the results", async () => {
  const receipt = await call("SearchWeb", { query: "testy", allowed_domains: ["example.org"], blocked_domains: ["docs.python.org"] });
  expect(receipt.isError).toBeUndefined();
  const result = await resultOf(receipt.text ?? "");
  expect(queries).toEqual(["site:example.org -site:docs.python.org testy"]);
  expect(result.text).toContain("Artykuł — example.org/artykul");
});

test("Fetch with prompt is accepted and keeps the prompt in the receipt data", async () => {
  const receipt = await call("Fetch", { url: `http://127.0.0.1:${server?.port ?? 0}/strona`, prompt: "what is this about" });
  expect(receipt.isError).toBeUndefined();
  expect((receipt.data as { prompt?: string }).prompt).toBe("what is this about");
  const result = await resultOf(receipt.text ?? "");
  expect(result.text).toContain("Fragment wyniku.");
});
