// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy parametru prompt narzędzia Fetch: ekstrakcja treści przez wstrzyknięty model oraz zwykłe
// pobranie treści z zachowaniem promptu w danych, gdy ekstraktora brak.

import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { ToolRegistry } from "../../../src/tools/tool.ts";
import { FETCH, fetchTool } from "../../../src/tools/web/fetch.ts";
import type { FetchExtractor } from "../../../src/tools/web/fetch.ts";
import { TestEnv, TestServer, testContext } from "./helpers.ts";

const server = new TestServer();
let env: TestEnv;

beforeAll(async () => { await server.start(); });
afterAll(async () => { await server.stop(); });
beforeEach(() => { server.hits.length = 0; env = new TestEnv(); });
afterEach(() => env.cleanup());

async function fetchWith(args: Record<string, unknown>, extract?: FetchExtractor): Promise<{ text: string; data: Record<string, unknown> }> {
  const registry = new ToolRegistry();
  registry.register(fetchTool({ env: env.env, ...(extract ? { extract } : {}) }));
  const result = await registry.call(FETCH, args, testContext(env));
  if (!result.ok) throw new Error(result.error.code + ": " + result.error.message);
  return { text: result.value.text ?? "", data: (result.value.data ?? {}) as Record<string, unknown> };
}

test("Fetch runs the extractor on the content when prompt and an extractor are present", async () => {
  let seenContent = "";
  const extract: FetchExtractor = async ({ prompt, url, content }) => {
    seenContent = content;
    return "SUMMARY for " + prompt + " @ " + new URL(url).pathname;
  };
  const out = await fetchWith({ url: server.base + "/article", prompt: "list the section headings" }, extract);
  expect(out.text).toBe("SUMMARY for list the section headings @ /article");
  expect(out.data["extracted"]).toBe(out.text);
  expect(out.data["prompt"]).toBe("list the section headings");
  expect(seenContent).toContain("Sekcja A");
});

test("Fetch returns the page content and keeps prompt in the data when no extractor is wired", async () => {
  const out = await fetchWith({ url: server.base + "/article", prompt: "what is this about" });
  expect(out.text.startsWith("@ etag=")).toBe(true);
  expect(out.text).toContain("Sekcja A");
  expect(out.data["prompt"]).toBe("what is this about");
  expect(out.data["extracted"]).toBeUndefined();
});

test("the Fetch schema declares prompt as an optional string field", () => {
  const properties = fetchTool({ env: env.env }).inputSchema.properties;
  expect(properties["prompt"]?.type).toBe("string");
  expect(fetchTool({ env: env.env }).inputSchema.required).toEqual(["url"]);
});
