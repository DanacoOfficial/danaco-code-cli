// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { ToolDefinition, ToolRegistry } from "../tool.ts";
import { resourceTools } from "../../programs/resources.ts";
import type { McpClientProvider } from "../../programs/resources.ts";

const EMPTY_PROVIDER: McpClientProvider = { serverNames: () => [], getClient: () => undefined };

function mcpTools(provider: McpClientProvider = EMPTY_PROVIDER): ToolDefinition[] {
  return resourceTools(provider);
}

function registerMcp(registry: ToolRegistry, provider: McpClientProvider = EMPTY_PROVIDER): void {
  for (const tool of mcpTools(provider)) {
    const outcome = registry.register(tool);
    if (!outcome.ok) throw outcome.error;
  }
}

export { mcpTools, registerMcp, EMPTY_PROVIDER };
export type { McpClientProvider };
