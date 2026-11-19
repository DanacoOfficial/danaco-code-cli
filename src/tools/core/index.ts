// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Publiczny interfejs rdzenia; podsystem nie wystawia narzędzi MCP.

import { ok } from "../../shared/index.ts";
import type { Result } from "../../shared/index.ts";
import type { ToolDefinition, ToolError, ToolRegistry } from "../tool.ts";

export * from "./environment.ts";
export * from "./settings.ts";
export * from "./setting.ts";
export * from "./audit.ts";
export * from "./mask.ts";
export * from "./guard.ts";
export * from "./cache.ts";
export * from "./overflow.ts";
export * from "./render.ts";
export * from "./results-output.ts";
export * from "./preview.ts";

/** Lista narzędzi jest pusta. */
const CORE_TOOLS: ToolDefinition[] = [];

function registerCore(registry: ToolRegistry): Result<void, ToolError> {
  for (const tool of CORE_TOOLS) {
    const registered = registry.register(tool);
    if (!registered.ok) return registered;
  }
  return ok(undefined);
}

export { CORE_TOOLS, registerCore };
