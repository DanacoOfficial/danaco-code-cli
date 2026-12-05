// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/meta/tool-search.ts
// Responsibility:   Moduł tool-search.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: tools/meta/tool-search — narzędzie ToolSearch.
 *
 * Odpowiedzialność: moduł definiuje narzędzie ToolSearch, które wyszukuje narzędzia odroczone po
 * nazwie albo słowach kluczowych i zwraca ich definicje gotowe do wywołania. Katalogiem są narzędzia
 * natywne wykazu startowego, a stan serwerów MCP podaje sesja Code CLI.
 *
 * Zależności: moduł korzysta z typów narzędzi Code CLI.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { markdown, viewModel } from "../../view/index.ts";
import { ToolError } from "../tool.ts";
import type { JsonSchemaObject, ToolContext, ToolDefinition, ToolResult } from "../tool.ts";

/**
 * To nazwa narzędzia wyszukiwania narzędzi odroczonych.
 */
const TOOL_SEARCH = "ToolSearch";

/** To narzędzie odroczone w katalogu: nazwa, opis i schemat wejścia do złożenia definicji. */
interface DeferredTool {
  readonly name: string;
  readonly description: string;
  readonly parameters?: JsonSchemaObject;
}

/** Serwer MCP, którego narzędzia nie zostały jeszcze pobrane. */
interface FailedServer {
  readonly name: string;
  readonly errorCode?: string;
  readonly error?: string;
}

/** To port katalogu: narzędzia odroczone i stan serwerów MCP. Domyślnie katalog jest pusty. */
interface ToolSearchDeps {
  catalog?: () => readonly DeferredTool[];
  pendingServers?: () => readonly string[];
  failedServers?: () => readonly FailedServer[];
}

/** To największa dopuszczalna wartość max_results. */
const MAX_RESULTS_CAP = 50;

/**
 * To opis narzędzia ToolSearch przekazywany modelowi.
 */
const TOOL_SEARCH_DESCRIPTION = `Wyszukuje narzędzia odroczone (deferred) i zwraca ich definicje w bloku <functions>, gotowe do wywołania.

# Instrukcje
- Narzędzia odroczone to narzędzia wykazu startowego: w żądaniu mają tylko nazwę, a ToolSearch zwraca ich pełny opis i schemat, ten sam, który przynosi zdarzenie definicji przy pierwszym wywołaniu.
- Formy zapytania: „select:A,B,C” pobiera narzędzia o dokładnych nazwach; „+term reszta” wymaga wyrazu term w nazwie i szereguje po pozostałych wyrazach; same słowa kluczowe szeregują po dopasowaniu w nazwie i opisie.
- max_results ogranicza liczbę zwróconych definicji (1–${MAX_RESULTS_CAP}).
- total_deferred_tools podaje liczbę wszystkich narzędzi odroczonych; pending_mcp_servers i failed_mcp_servers wskazują serwery MCP bez pobranych narzędzi.

NIE należy używać do narzędzi już dostępnych; ich schematy są znane bez wyszukiwania.

Przykład: query „select:Fetch,SearchWeb”, max_results 5.`;

/**
 * To schemat wejścia narzędzia ToolSearch: zapytanie oraz największa liczba zwracanych definicji.
 */
const TOOL_SEARCH_SCHEMA: JsonSchemaObject = {
  type: "object",
  properties: {
    query: { type: "string", description: "Zapytanie: „select:<nazwy>”, „+wyraz reszta” albo słowa kluczowe. Domyślnie brak (wymagane)." },
    max_results: { type: "integer", minimum: 1, maximum: MAX_RESULTS_CAP, description: "Najwyższa liczba zwróconych definicji (1–" + MAX_RESULTS_CAP + "). Domyślnie brak (wymagane)." },
  },
  required: ["query", "max_results"],
  additionalProperties: false,
};

/** To wybór po dokładnych nazwach z „select:…”, z zachowaniem kolejności zapytania. */
function selectByName(query: string, catalog: readonly DeferredTool[]): DeferredTool[] {
  const names = query.slice("select:".length).split(",").map((name) => name.trim()).filter((name) => name !== "");
  const byName = new Map(catalog.map((tool) => [tool.name, tool]));
  const matched: DeferredTool[] = [];
  for (const name of names) {
    const tool = byName.get(name);
    if (tool !== undefined && !matched.includes(tool)) matched.push(tool);
  }
  return matched;
}

/** Punktacja dopasowania: wyraz w nazwie waży więcej niż w opisie. */
function scoreTool(tool: DeferredTool, terms: readonly string[]): number {
  const name = tool.name.toLowerCase();
  const description = tool.description.toLowerCase();
  let score = 0;
  for (const term of terms) {
    if (name.includes(term)) score += 2;
    else if (description.includes(term)) score += 1;
  }
  return score;
}

/** Szereguje katalog po dopasowaniu; wyrazy z „+” są wymagane w nazwie. */
function rankByKeywords(query: string, catalog: readonly DeferredTool[]): DeferredTool[] {
  const tokens = query.split(/\s+/).filter((token) => token !== "");
  const required = tokens.filter((token) => token.startsWith("+")).map((token) => token.slice(1).toLowerCase()).filter((token) => token !== "");
  const terms = tokens.filter((token) => !token.startsWith("+")).map((token) => token.toLowerCase());
  const eligible = catalog.filter((tool) => required.every((term) => tool.name.toLowerCase().includes(term)));
  if (terms.length === 0) return required.length === 0 ? [...eligible] : eligible;
  return eligible
    .map((tool) => ({ tool, score: scoreTool(tool, terms) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => (b.score - a.score) || a.tool.name.localeCompare(b.tool.name))
    .map((entry) => entry.tool);
}

/** Dobiera narzędzia dla zapytania zależnie od jego formy. */
function matchTools(query: string, catalog: readonly DeferredTool[]): DeferredTool[] {
  return query.startsWith("select:") ? selectByName(query, catalog) : rankByKeywords(query, catalog);
}

/** Składa blok <functions> z definicjami dopasowanych narzędzi. */
function renderFunctions(tools: readonly DeferredTool[]): string {
  if (tools.length === 0) return "<functions>\n</functions>";
  const lines = tools.map((tool) => "<function>" + JSON.stringify({ description: tool.description, name: tool.name, parameters: tool.parameters ?? { type: "object", properties: {} } }) + "</function>");
  return "<functions>\n" + lines.join("\n") + "\n</functions>";
}

/**
 * Tworzy definicję narzędzia ToolSearch. Narzędzie jest odczytowe; kontrola uprawnień rozstrzyga je
 * przed wywołaniem. Bez katalogu z zależności wynik ma pustą listę dopasowań.
 */
function createToolSearchTool(deps: ToolSearchDeps = {}): ToolDefinition {
  return {
    name: TOOL_SEARCH,
    title: "Wyszukiwanie narzędzi odroczonych",
    description: TOOL_SEARCH_DESCRIPTION,
    inputSchema: TOOL_SEARCH_SCHEMA,
    sideEffects: "read",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async run(input, _context: ToolContext): Promise<ToolResult> {
      const query = typeof input["query"] === "string" ? input["query"].trim() : "";
      if (query === "") throw new ToolError("invalid_argument", "Field query must not be empty.");
      const catalog = deps.catalog?.() ?? [];
      const pending = deps.pendingServers?.() ?? [];
      const failed = deps.failedServers?.() ?? [];
      const maxResults = typeof input["max_results"] === "number" ? input["max_results"] : MAX_RESULTS_CAP;
      const matched = matchTools(query, catalog).slice(0, maxResults);
      const data: Record<string, unknown> = { matches: matched.map((tool) => tool.name), query, total_deferred_tools: catalog.length };
      if (pending.length > 0) data["pending_mcp_servers"] = [...pending];
      if (failed.length > 0) data["failed_mcp_servers"] = failed.map((server) => ({ name: server.name, ...(server.errorCode !== undefined ? { errorCode: server.errorCode } : {}), ...(server.error !== undefined ? { error: server.error } : {}) }));
      const summary = matched.length + " of " + catalog.length + " deferred tool(s) matched \"" + query + "\".";
      const text = summary + "\n" + renderFunctions(matched);
      return { view: viewModel(markdown(text)), data, text };
    },
  };
}

/**
 * To domyślny zestaw narzędzi pomocniczych.
 */
const META_TOOLS: readonly ToolDefinition[] = [createToolSearchTool()];

export { TOOL_SEARCH, TOOL_SEARCH_DESCRIPTION, TOOL_SEARCH_SCHEMA, createToolSearchTool, matchTools, renderFunctions, META_TOOLS };
export type { DeferredTool, FailedServer, ToolSearchDeps };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
