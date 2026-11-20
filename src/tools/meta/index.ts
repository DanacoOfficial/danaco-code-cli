// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { ToolDefinition, ToolRegistry } from "../tool.ts";
import { META_TOOLS, createToolSearchTool } from "./tool-search.ts";
import type { ToolSearchDeps } from "./tool-search.ts";

function metaTools(deps: ToolSearchDeps = {}): ToolDefinition[] {
  return [createToolSearchTool(deps)];
}

function registerMeta(registry: ToolRegistry, deps: ToolSearchDeps = {}): void {
  for (const tool of metaTools(deps)) {
    const outcome = registry.register(tool);
    if (!outcome.ok) throw outcome.error;
  }
}

export { META_TOOLS, metaTools, registerMeta };
export { TOOL_SEARCH, createToolSearchTool } from "./tool-search.ts";
export type { DeferredTool, FailedServer, ToolSearchDeps } from "./tool-search.ts";
