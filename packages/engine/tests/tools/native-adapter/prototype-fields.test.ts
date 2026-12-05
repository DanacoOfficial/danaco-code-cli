// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/native-adapter/prototype-fields.test.ts
// Responsibility:   Testy pól pierwowzoru narzędzi Fetch i SearchWeb: przekład na pola narzędzi natywnych, walidacja list domen, wywołanie przez sesję narzędzi natywnych z lokalnym dostawcą wyszukiwania oraz wynik dostosowany w połączeniu sesji (filtr domen, wyciąg treści strony) i schemat w zdarzeniu definicji.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DeliveryInbox, createNativeLink } from "@danaco-code-cli/engine/engine/index.ts";
import type { DeliveryItem } from "@danaco-code-cli/engine/engine/deliveries.ts";
import type { Delivered } from "@danaco-code-cli/engine/tools/native-adapter/contract.ts";
import { fetchInput, filterByDomains, hostMatchesDomain, searchInput } from "@danaco-code-cli/engine/tools/native-adapter/prototype-fields.ts";
import type { FetchExtractor } from "@danaco-code-cli/engine/tools/native-adapter/prototype-fields.ts";
import { NativeSessions } from "@danaco-code-cli/engine/tools/native-adapter/session.ts";
import { searchTool } from "@danaco-code-cli/engine/tools/native/web/search.ts";
import { createBuiltinRegistry, createToolContext, runBuiltinTool } from "@danaco-code-cli/engine/tools/registry.ts";
import type { ToolContext, ToolRegistry, ToolResult } from "@danaco-code-cli/engine/tools/tool.ts";

function hit(url: string, title: string, snippet: string): string {
  return `<div class="result results_links web-result"><div class="links_main result__body">
<h2 class="result__title"><a rel="nofollow" class="result__a" href="${url}">${title}</a></h2>
<a class="result__snippet" href="${url}">${snippet}</a></div></div>`;
}

const RESULTS = `<!DOCTYPE html><html><body><div id="links" class="results">
${hit("https://example.org/artykul", "Artykuł", "Fragment wyniku.")}
${hit("https://docs.python.org/3/", "Dokumentacja Pythona", "Opis języka.")}
${hit("https://example.net/strona", "Strona", "Inna domena.")}
</div></body></html>`;

const SIX_DOMAINS = ["python.org", "example.org", "a.test", "b.test", "c.test", "d.test"];
const ELEVEN_DOMAINS = ["example.net", "a.test", "b.test", "c.test", "d.test", "e.test", "f.test", "g.test", "h.test", "i.test", "python.org"];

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
    DANACO_CODE_CLI_TOOLS_WEB_SEARCH_URL: `http://127.0.0.1:${server?.port ?? 0}/html/`,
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

/** Połączenie sesji Code CLI z narzędziami natywnymi; zdarzenia przyjęte do kontekstu agenta trafiają do `accepted`. */
function linked(extract?: FetchExtractor): { accepted: DeliveryItem[]; next(match: (item: DeliveryItem) => boolean): Promise<DeliveryItem>; close(): Promise<void> } {
  const accepted: DeliveryItem[] = [];
  const arrivals: Array<() => void> = [];
  const inbox = new DeliveryInbox({ wakeDelayMs: 5 });
  const accept = inbox.accept.bind(inbox);
  inbox.accept = (item) => {
    accepted.push(item);
    accept(item);
    for (const arrival of arrivals.splice(0)) arrival();
  };
  const link = createNativeLink({ sessions, inbox, context, ...(extract === undefined ? {} : { extract }) });
  link.attach();
  return {
    accepted,
    async next(match) {
      for (;;) {
        const found = accepted.find(match);
        if (found !== undefined) return found;
        await new Promise<void>((resolve) => arrivals.push(resolve));
      }
    },
    close: () => link.close("test finished"),
  };
}

const resultFor = (id: string) => (item: DeliveryItem) => item.event.type === "result" && item.event.id === id;

test("six allowed domains with one query stay within the query limit: the query goes without operators and with the largest result count", () => {
  expect(searchInput({ query: "x", allowed_domains: SIX_DOMAINS })).toEqual({ query: "x", limit: 10 });
  expect(searchInput({ query: "x", queries: ["y"], allowed_domains: ["a.test", "b.test", "c.test"], limit: 3 })).toEqual({ query: "x", queries: ["y"], limit: 3 });
  expect(searchInput({ query: "x", blocked_domains: ELEVEN_DOMAINS })).toEqual({ query: "x", exclude_sites: ELEVEN_DOMAINS.slice(0, 10) });
  expect(() => searchInput({ query: "x", allowed_domains: ["a.test"], format: "json" })).toThrow("format json");
});

test("hostMatchesDomain and filterByDomains match exact hosts and subdomains", () => {
  expect(hostMatchesDomain("docs.python.org", "python.org")).toBe(true);
  expect(hostMatchesDomain("evil-python.org", "python.org")).toBe(false);
  const rows = [{ title: "a", url: "https://a.test/", snippet: "" }, { title: "b", url: "https://b.test/", snippet: "" }];
  expect(filterByDomains(rows, ["a.test"], []).map((row) => row.url)).toEqual(["https://a.test/"]);
  expect(filterByDomains(rows, [], ["b.test"]).map((row) => row.url)).toEqual(["https://a.test/"]);
  expect(filterByDomains(rows, [], []).length).toBe(2);
});

test("allowed_domains keeps only matching domains and their subdomains, also for more domains than the query limit", async () => {
  const session = linked();
  try {
    const receipt = await call("SearchWeb", { query: "testy", allowed_domains: SIX_DOMAINS });
    expect(receipt.isError).toBeUndefined();
    const result = await session.next(resultFor(receipt.text ?? ""));
    expect(queries).toEqual(["testy"]);
    expect(result.text).toContain("Domain filter (allowed_domains: python.org, example.org, a.test, b.test, c.test, d.test): kept 2 of 3 results.");
    expect(result.text).toContain("1. Artykuł — example.org/artykul");
    expect(result.text).toContain("2. Dokumentacja Pythona — docs.python.org/3");
    expect(result.text).not.toContain("example.net");
    const data = (result.event as { data?: { results?: Array<{ url: string }>; count?: number } }).data;
    expect(data?.results?.map((row) => row.url)).toEqual(["https://example.org/artykul", "https://docs.python.org/3/"]);
    expect(data?.count).toBe(2);
  } finally {
    await session.close();
  }
});

test("blocked_domains with more domains than exclude_sites allows drops every matching result", async () => {
  const session = linked();
  try {
    const receipt = await call("SearchWeb", { query: "testy", blocked_domains: ELEVEN_DOMAINS });
    expect(receipt.isError).toBeUndefined();
    const result = await session.next(resultFor(receipt.text ?? ""));
    expect(queries[0]?.split(" ").filter((part) => part.startsWith("-site:")).length).toBe(10);
    expect(result.text).toContain("kept 1 of 3 results.");
    expect(result.text).toContain("1. Artykuł — example.org/artykul");
    expect(result.text).not.toContain("docs.python.org");
  } finally {
    await session.close();
  }
});

test("Fetch runs the extractor on the content when prompt and an extractor are present", async () => {
  let seen = { prompt: "", url: "", content: "" };
  const session = linked(async ({ prompt, url, content }) => {
    seen = { prompt, url, content };
    return "SUMMARY for " + prompt + " @ " + new URL(url).pathname;
  });
  try {
    const url = `http://127.0.0.1:${server?.port ?? 0}/article`;
    const receipt = await call("Fetch", { url, prompt: "list the section headings" });
    const result = await session.next(resultFor(receipt.text ?? ""));
    expect(result.text).toContain("SUMMARY for list the section headings @ /article");
    expect(result.text).not.toContain("Fragment wyniku.");
    const data = (result.event as { data?: Record<string, unknown> }).data ?? {};
    expect(data["extracted"]).toBe("SUMMARY for list the section headings @ /article");
    expect(data["prompt"]).toBe("list the section headings");
    expect(seen.content).toContain("Fragment wyniku.");
    expect(seen.url).toBe(url);
  } finally {
    await session.close();
  }
});

test("Fetch delivers the page content with a note when the extractor fails", async () => {
  const session = linked(async () => {
    throw new Error("model unavailable");
  });
  try {
    const receipt = await call("Fetch", { url: `http://127.0.0.1:${server?.port ?? 0}/article`, prompt: "summarize" });
    const result = await session.next(resultFor(receipt.text ?? ""));
    expect(result.text).toContain("The prompt was not applied (model unavailable); the page content follows.");
    expect(result.text).toContain("Fragment wyniku.");
  } finally {
    await session.close();
  }
});

test("the Fetch schema delivered to the model declares prompt as an optional string field", async () => {
  const session = linked();
  try {
    await call("Fetch", { definition: true });
    const definition = await session.next((item) => item.event.type === "definition" && item.event.tool === "Fetch");
    const schema = JSON.parse(definition.text.split("\n")[definition.text.split("\n").indexOf("Schemat wejścia:") + 1] ?? "{}") as { properties: Record<string, { type?: string }>; required?: string[] };
    expect(schema.properties["prompt"]?.type).toBe("string");
    expect(schema.required ?? []).not.toContain("prompt");
  } finally {
    await session.close();
  }
});

test("the SearchWeb schema delivered to the model declares allowed_domains and blocked_domains as string arrays", async () => {
  const session = linked();
  try {
    await call("SearchWeb", { definition: true });
    const definition = await session.next((item) => item.event.type === "definition" && item.event.tool === "SearchWeb");
    const lines = definition.text.split("\n");
    const schema = JSON.parse(lines[lines.indexOf("Schemat wejścia:") + 1] ?? "{}") as { properties: Record<string, { type?: string; items?: { type?: string } }> };
    expect(schema.properties["allowed_domains"]?.type).toBe("array");
    expect(schema.properties["allowed_domains"]?.items?.type).toBe("string");
    expect(schema.properties["blocked_domains"]?.items?.type).toBe("string");
  } finally {
    await session.close();
  }
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
