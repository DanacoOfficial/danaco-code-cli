// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Definicje narzędzi `Fetch` i `SearchWeb` (zależnie od SEARCH_ENABLED) i ich rejestracja.

import type { ToolDefinition, ToolRegistry } from "../tool.ts";
import type { EnvSource } from "../../config/index.ts";
import { fetchTool } from "./fetch.ts";
import type { FetchDeps } from "./fetch.ts";
import { searchEnabled, searchTool } from "./search.ts";

/** Definicje narzędzi podsystemu; `SearchWeb` znika przy SEARCH_ENABLED=0. */
function webTools(deps: FetchDeps = {}): ToolDefinition[] {
  const env: EnvSource = deps.env ?? {};
  const tools = [fetchTool(deps)];
  if (searchEnabled(env)) tools.push(searchTool(deps));
  return tools;
}

/** Narzędzia z wartościami domyślnymi grupy. */
const WEB_TOOLS: ToolDefinition[] = webTools();

function registerWeb(registry: ToolRegistry, deps: FetchDeps = {}): number {
  let count = 0;
  for (const tool of webTools(deps)) if (registry.register(tool).ok) count++;
  return count;
}

export { WEB_TOOLS, webTools, registerWeb };
export * from "./config.ts";
export { WebError, parseUrl, blockedReason, resolveHost, sanitizeHeaders } from "./url.ts";
export { fetchUrl } from "./http.ts";
export type { WebResponse, FetchOptions } from "./http.ts";
export { renderResponse, decodeBody, classify, RESULT_FORMATS } from "./render.ts";
export type { RenderOptions, Rendered } from "./render.ts";
export { paginate, jsonSelect } from "./select.ts";
export { FETCH, fetchTool } from "./fetch.ts";
export { SEARCH, searchTool, parseResults, resolveTarget, requestAddress } from "./search.ts";
export { emitWeb, latestWeb } from "./preview.ts";
export { mask } from "./mask.ts";
