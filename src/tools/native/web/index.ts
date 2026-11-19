// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { ToolDefinition } from "../core/index.ts";
import { fetchTool } from "./fetch.ts";
import type { WebDeps } from "./fetch.ts";
import { searchTool } from "./search.ts";

function webTools(deps: WebDeps = {}): ToolDefinition[] {
  return [fetchTool(deps), searchTool(deps)];
}

const tools: readonly ToolDefinition[] = webTools();

export { tools, webTools };
export type { WebDeps };
