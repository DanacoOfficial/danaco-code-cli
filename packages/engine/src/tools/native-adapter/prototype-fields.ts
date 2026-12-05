// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native-adapter/prototype-fields.ts
// Responsibility:   Pola wejścia Fetch i SearchWeb udostępniane modelowi (prompt, allowed_domains, blocked_domains): deklaracja w schemacie dla modelu, przekład na pola narzędzi natywnych przed przekazaniem wywołania oraz dostosowanie doręczonego wyniku (wyciąg treści strony modelem, filtr wyników po domenach).
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { existsSync, readFileSync } from "node:fs";
import type { EnvSource } from "@danaco-code-cli/config/index.ts";
import type { DefinitionEvent, ResultEvent } from "../native/core/index.ts";
import { readWebSettings } from "../native/web/config.ts";
import { ToolError } from "../tool.ts";
import type { JsonSchemaObject, ToolDefinition } from "../tool.ts";

const FETCH = "Fetch";
const SEARCH = "SearchWeb";
const ALLOWED = "allowed_domains";
const BLOCKED = "blocked_domains";
const DOMAIN_PATTERN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}$/;
/** To limit pola `exclude_sites` w schemacie natywnego SearchWeb. */
const EXCLUDE_SITES_MAX = 10;
/** Treść strony dłuższa od tego limitu jest przycinana przed wyciągiem modelu. */
const EXTRACT_CONTENT_MAX = 100_000;
const SCHEMA_LINE = "Schemat wejścia:";

type Input = Record<string, unknown>;

interface SearchHit {
  title: string;
  url: string;
  snippet: string;
}

/** To dostosowanie wyniku zadania natywnego wywołanego polami udostępnianymi modelowi. */
type ResultAdaptation = { kind: "fetch"; prompt: string; url: string } | { kind: "domains"; allowed: string[]; blocked: string[] };

/** To wyciąg treści strony modelem według pola `prompt`. */
type FetchExtractor = (request: { prompt: string; url: string; content: string; title: string }) => Promise<string>;

interface PreparedCall {
  input: Input;
  adaptation?: ResultAdaptation;
}

interface SearchLimits {
  queries: number;
  results: number;
}

const FETCH_FIELDS: JsonSchemaObject["properties"] = {
  prompt: {
    type: "string",
    description: "Instruction describing what to extract from the page; the result is then the answer of a model that reads the page content, and the full page stays in the result file. Default: none (the page content).",
  },
};

const SEARCH_FIELDS: JsonSchemaObject["properties"] = {
  [ALLOWED]: {
    type: "array",
    items: { type: "string" },
    description: "Only results from these domains and their subdomains (example.org). Excludes site, format json and fields. Default: all domains.",
  },
  [BLOCKED]: {
    type: "array",
    items: { type: "string" },
    description: "Results from these domains and their subdomains are left out (example.org). Excludes format json and fields. Default: none.",
  },
};

function without(input: Input, fields: readonly string[]): Input {
  return Object.fromEntries(Object.entries(input).filter(([key]) => !fields.includes(key)));
}

function hostOf(value: string): string {
  const text = value.trim().toLowerCase();
  try {
    return new URL(text.includes("//") ? text : "http://" + text).hostname;
  } catch {
    return "";
  }
}

function domainList(input: Input, field: string): string[] {
  const value = input[field];
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new ToolError("invalid_argument", "Field " + field + " must be an array of domain names.");
  return value.map((item) => {
    if (typeof item !== "string") throw new ToolError("invalid_argument", "Field " + field + " must contain only domain names.");
    const host = hostOf(item);
    if (!DOMAIN_PATTERN.test(host)) throw new ToolError("invalid_argument", "Field " + field + " must contain domain names, e.g. example.org.");
    return host;
  });
}

function queriesOf(input: Input): string[] {
  const first = typeof input["query"] === "string" ? [input["query"]] : [];
  const extra = Array.isArray(input["queries"]) ? input["queries"].filter((query): query is string => typeof query === "string") : [];
  return [...first, ...extra];
}

/** Host należy do domeny, gdy jest nią albo jej poddomeną. */
function hostMatchesDomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith("." + domain);
}

/** Wyniki zawężone do domen dozwolonych (gdy lista nie jest pusta) i bez domen zablokowanych. */
function filterByDomains<T extends { url: string }>(rows: readonly T[], allowed: readonly string[], blocked: readonly string[]): T[] {
  return rows.filter((row) => {
    const host = hostOf(row.url);
    if (allowed.length > 0 && !allowed.some((domain) => hostMatchesDomain(host, domain))) return false;
    return !blocked.some((domain) => hostMatchesDomain(host, domain));
  });
}

function searchLimits(env: EnvSource): SearchLimits {
  const settings = readWebSettings(env);
  return { queries: settings.SEARCH_QUERIES_MAX, results: settings.SEARCH_MAX_LIMIT };
}

/**
 * Domeny zablokowane dołączają do `exclude_sites` w granicy limitu. Kilka domen dozwolonych daje zapytania
 * z `site:`, gdy mieszczą się w limicie zapytań, a inaczej zapytania bez operatora z największą liczbą
 * wyników; filtr domen po doręczeniu znosi limit długości list.
 */
function searchInput(input: Input, limits: SearchLimits = { queries: 5, results: 10 }): Input {
  if (!Object.hasOwn(input, ALLOWED) && !Object.hasOwn(input, BLOCKED)) return input;
  const allowed = domainList(input, ALLOWED);
  const blocked = domainList(input, BLOCKED);
  const next = without(input, [ALLOWED, BLOCKED]);
  if (allowed.length + blocked.length > 0 && (next["format"] === "json" || next["fields"] !== undefined))
    throw new ToolError("invalid_argument", "Fields allowed_domains and blocked_domains work with the text result; omit format json and fields.");
  if (blocked.length > 0) next["exclude_sites"] = [...(Array.isArray(next["exclude_sites"]) ? next["exclude_sites"] : []), ...blocked].slice(0, EXCLUDE_SITES_MAX);
  if (allowed.length === 0) return next;
  if (next["site"] !== undefined) throw new ToolError("invalid_argument", "Fields site and allowed_domains cannot be combined.");
  if (allowed.length === 1) return { ...next, site: allowed[0] };
  const queries = queriesOf(next);
  if (queries.length * allowed.length > limits.queries) return next["limit"] === undefined ? { ...next, limit: limits.results } : next;
  return { ...without(next, ["query"]), queries: queries.flatMap((query) => allowed.map((domain) => query + " site:" + domain)) };
}

/** Pole `prompt` nie trafia do narzędzia natywnego; wyciąg według niego powstaje po doręczeniu wyniku. */
function fetchInput(input: Input): { input: Input; prompt: string | undefined } {
  const prompt = input["prompt"];
  if (prompt === undefined) return { input, prompt: undefined };
  if (typeof prompt !== "string") throw new ToolError("invalid_argument", "Field prompt must be a string.");
  return { input: without(input, ["prompt"]), prompt: prompt.trim() === "" ? undefined : prompt.trim() };
}

/** To wejście dla narzędzia natywnego i dostosowanie jego wyniku dla pól udostępnianych modelowi. */
function prototypeCall(tool: string, input: Input, env: EnvSource): PreparedCall {
  if (tool === SEARCH) {
    const allowed = domainList(input, ALLOWED);
    const blocked = domainList(input, BLOCKED);
    const translated = searchInput(input, searchLimits(env));
    return allowed.length + blocked.length === 0 ? { input: translated } : { input: translated, adaptation: { kind: "domains", allowed, blocked } };
  }
  if (tool !== FETCH) return { input };
  const translated = fetchInput(input);
  if (translated.prompt === undefined) return { input: translated.input };
  return { input: translated.input, adaptation: { kind: "fetch", prompt: translated.prompt, url: typeof input["url"] === "string" ? input["url"] : "" } };
}

/** To schemat narzędzia natywnego z polami udostępnianymi modelowi. */
function prototypeSchema(tool: string, schema: JsonSchemaObject): JsonSchemaObject {
  const fields = tool === FETCH ? FETCH_FIELDS : tool === SEARCH ? SEARCH_FIELDS : undefined;
  return fields === undefined ? schema : { ...schema, properties: { ...schema.properties, ...fields } };
}

/** To zdarzenie definicji Fetch albo SearchWeb ze schematem uzupełnionym o pola udostępniane modelowi. */
function adaptDefinition(event: DefinitionEvent): DefinitionEvent {
  if (event.tool !== FETCH && event.tool !== SEARCH) return event;
  const lines = event.text.split("\n");
  const at = lines.indexOf(SCHEMA_LINE);
  if (at < 0 || at + 1 >= lines.length) return event;
  try {
    const schema = JSON.parse(lines[at + 1] ?? "") as JsonSchemaObject;
    lines[at + 1] = JSON.stringify(prototypeSchema(event.tool, schema));
  } catch {
    return event;
  }
  const text = lines.join("\n");
  return { ...event, text, chars: text.length };
}

function shortAddress(address: string): string {
  return address.replace(/^https:\/\//i, "").replace(/\/$/, "");
}

/** To granice bloków wyników w tekście SearchWeb: wiersz `N. tytuł — adres` każdego wyniku po kolei. */
function blockStarts(lines: readonly string[], rows: readonly SearchHit[]): number[] | undefined {
  const starts: number[] = [];
  let index = 0;
  for (const [position, line] of lines.entries()) {
    const row = rows[index];
    if (row === undefined) break;
    const match = /^(\d+)\. /.exec(line);
    if (match !== null && line.slice(match[0].length) === row.title + " — " + shortAddress(row.url)) {
      starts.push(position);
      index += 1;
    }
  }
  return starts.length === rows.length ? starts : undefined;
}

/** To tekst z blokami wyników zachowanych przez filtr, z numeracją od pierwszego numeru strony wyników. */
function filteredText(text: string, rows: readonly SearchHit[], kept: ReadonlySet<SearchHit>, note: string): string {
  const lines = text.split("\n");
  const starts = blockStarts(lines, rows);
  const first = starts === undefined ? 1 : Number(/^(\d+)\./.exec(lines[starts[0] ?? 0] ?? "")?.[1] ?? "1");
  if (starts === undefined) {
    const rendered = rows.filter((row) => kept.has(row)).map((row, index) => first + index + ". " + row.title + " — " + shortAddress(row.url) + (row.snippet ? "\n   " + row.snippet : ""));
    return [note, ...rendered].join("\n");
  }
  const tailStart = lines.findIndex((line, position) => position > (starts.at(-1) ?? 0) && /^\+\d+: cursor=\d+$/.test(line));
  const end = tailStart < 0 ? lines.length : tailStart;
  const blocks: string[][] = [];
  rows.forEach((row, index) => {
    if (!kept.has(row)) return;
    const block = lines.slice(starts[index], starts[index + 1] ?? end);
    blocks.push([String(first + blocks.length) + block[0]?.slice(block[0].indexOf(".")), ...block.slice(1)]);
  });
  const head = lines.slice(0, starts[0]);
  const tail = tailStart < 0 ? [] : lines.slice(tailStart);
  return [...head, note, ...blocks.flat(), ...tail].join("\n");
}

function searchResult(event: ResultEvent, allowed: readonly string[], blocked: readonly string[]): ResultEvent {
  const data = event.data as { results?: unknown } | undefined;
  if (data === undefined || !Array.isArray(data.results)) return event;
  const rows = data.results as SearchHit[];
  const kept = filterByDomains(rows, allowed, blocked);
  if (kept.length === rows.length) return event;
  const note = "Domain filter (" + [allowed.length > 0 ? ALLOWED + ": " + allowed.join(", ") : "", blocked.length > 0 ? BLOCKED + ": " + blocked.join(", ") : ""].filter((part) => part !== "").join("; ") + "): kept " + kept.length + " of " + rows.length + " results.";
  const text = filteredText(event.text, rows, new Set(kept), note);
  return { ...event, text, chars: text.length, omitted: 0, data: { ...data, results: kept, count: kept.length } };
}

function fullText(event: ResultEvent): string {
  if (event.omitted > 0 && event.resultPath !== "" && existsSync(event.resultPath)) {
    try {
      return readFileSync(event.resultPath, "utf8");
    } catch {
      return event.text;
    }
  }
  return event.text;
}

async function fetchResult(event: ResultEvent, prompt: string, url: string, extract: FetchExtractor | undefined): Promise<ResultEvent> {
  if (extract === undefined) return event;
  const data = typeof event.data === "object" && event.data !== null ? (event.data as Record<string, unknown>) : {};
  const page = fullText(event);
  const content = page.length > EXTRACT_CONTENT_MAX ? page.slice(0, EXTRACT_CONTENT_MAX) + "\n\n[Content truncated due to length...]" : page;
  let extracted: string;
  try {
    extracted = (await extract({ prompt, url: typeof data["url"] === "string" ? data["url"] : url, content, title: typeof data["title"] === "string" ? data["title"] : "" })).trim();
  } catch (failure) {
    const reason = failure instanceof Error ? failure.message : String(failure);
    return { ...event, text: "The prompt was not applied (" + reason + "); the page content follows.\n\n" + event.text, data: { ...data, prompt } };
  }
  if (extracted === "") return { ...event, text: "The model that reads the content gave no answer; the page content follows.\n\n" + event.text, data: { ...data, prompt } };
  return { ...event, text: extracted, chars: extracted.length, omitted: 0, data: { ...data, prompt, extracted } };
}

/** Wynik po doręczeniu: błąd i wynik bez zmian od `unchanged_since` przechodzą bez zmian, SearchWeb przechodzi filtr domen, Fetch z `prompt` daje wyciąg. */
async function adaptResult(event: ResultEvent, adaptation: ResultAdaptation, extract?: FetchExtractor): Promise<ResultEvent> {
  if (event.isError || (event.data as { unchanged?: unknown } | undefined)?.unchanged === true) return event;
  if (adaptation.kind === "domains") return searchResult(event, adaptation.allowed, adaptation.blocked);
  return fetchResult(event, adaptation.prompt, adaptation.url, extract);
}

/** Pole `prompt` Fetch zostaje w danych potwierdzenia wywołania. */
function withPrototypeFields(tool: ToolDefinition): ToolDefinition {
  if (tool.name !== FETCH) return tool;
  return {
    ...tool,
    run: async (input, context) => {
      const result = await tool.run(input, context);
      const prompt = typeof input["prompt"] === "string" ? input["prompt"].trim() : "";
      if (prompt === "") return result;
      const data = typeof result.data === "object" && result.data !== null ? result.data : {};
      return { ...result, data: { ...data, prompt } };
    },
  };
}

/**
 * To prompt modelu wyciągu treści strony dla wariantu domeny niezatwierdzonej zawczasu, z regułami
 * cytatów ograniczającymi długość przytoczeń.
 */
function extractionPrompt(content: string, prompt: string): string {
  return [
    "",
    "Web page content:",
    "---",
    content,
    "---",
    "",
    prompt,
    "",
    "Provide a concise response based only on the content above. In your response:",
    " - Enforce a strict 125-character maximum for quotes from any source document. Open Source Software is ok as long as we respect the license.",
    " - Use quotation marks for exact language from articles; any language outside of the quotation should never be word-for-word the same.",
    " - You are not a lawyer and never comment on the legality of your own prompts and responses.",
    " - Never produce or reproduce exact song lyrics.",
    "",
  ].join("\n");
}

export { adaptDefinition, adaptResult, extractionPrompt, fetchInput, filterByDomains, hostMatchesDomain, prototypeCall, prototypeSchema, searchInput, withPrototypeFields };
export type { FetchExtractor, PreparedCall, ResultAdaptation };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
