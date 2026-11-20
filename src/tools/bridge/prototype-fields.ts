// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Pola wejścia Fetch i SearchWeb w nazwach pierwowzoru (prompt, allowed_domains, blocked_domains)
// przekładane na pola narzędzi natywnych przed przekazaniem wywołania.

import { ToolError } from "../tool.ts";
import type { ToolDefinition } from "../tool.ts";

const FETCH = "Fetch";
const SEARCH = "SearchWeb";
const ALLOWED = "allowed_domains";
const BLOCKED = "blocked_domains";
const DOMAIN_PATTERN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}$/;

type Input = Record<string, unknown>;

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

/**
 * `blocked_domains` dołącza do `exclude_sites`. Jedna domena `allowed_domains` staje się polem `site`;
 * kilka domen daje dla każdego zapytania osobne zapytanie z operatorem `site:`, a SearchWeb scala
 * wyniki bez powtórzonych adresów.
 */
function searchInput(input: Input): Input {
  if (!Object.hasOwn(input, ALLOWED) && !Object.hasOwn(input, BLOCKED)) return input;
  const allowed = domainList(input, ALLOWED);
  const blocked = domainList(input, BLOCKED);
  const next = without(input, [ALLOWED, BLOCKED]);
  if (blocked.length > 0) next["exclude_sites"] = [...(Array.isArray(next["exclude_sites"]) ? next["exclude_sites"] : []), ...blocked];
  if (allowed.length === 0) return next;
  if (next["site"] !== undefined) throw new ToolError("invalid_argument", "Fields site and allowed_domains cannot be combined.");
  if (allowed.length === 1) return { ...next, site: allowed[0] };
  const queries = queriesOf(next).flatMap((query) => allowed.map((domain) => query + " site:" + domain));
  return { ...without(next, ["query"]), queries };
}

/** Pole `prompt` nie trafia do narzędzia natywnego; zostaje w danych potwierdzenia wywołania. */
function fetchInput(input: Input): { input: Input; prompt: string | undefined } {
  const prompt = input["prompt"];
  if (prompt === undefined) return { input, prompt: undefined };
  if (typeof prompt !== "string") throw new ToolError("invalid_argument", "Field prompt must be a string.");
  return { input: without(input, ["prompt"]), prompt: prompt.trim() === "" ? undefined : prompt.trim() };
}

function withPrototypeFields(tool: ToolDefinition): ToolDefinition {
  if (tool.name === SEARCH) return { ...tool, run: (input, context) => tool.run(searchInput(input), context) };
  if (tool.name !== FETCH) return tool;
  return {
    ...tool,
    run: async (input, context) => {
      const translated = fetchInput(input);
      const result = await tool.run(translated.input, context);
      if (translated.prompt === undefined) return result;
      const data = typeof result.data === "object" && result.data !== null ? result.data : {};
      return { ...result, data: { ...data, prompt: translated.prompt } };
    },
  };
}

export { fetchInput, searchInput, withPrototypeFields };
