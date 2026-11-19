// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Narzędzia Status i Report oraz ich rejestracja.

import type { ToolDefinition, ToolRegistry } from "../tool.ts";
import { REPORT_TOOL } from "./report.ts";
import { STATUS_TOOL } from "./status.ts";

const SESSION_TOOLS: ToolDefinition[] = [REPORT_TOOL, STATUS_TOOL];

function registerSession(registry: ToolRegistry): void {
  for (const tool of SESSION_TOOLS) {
    const outcome = registry.register(tool);
    if (!outcome.ok) throw outcome.error;
  }
}

export { SESSION_TOOLS, registerSession };
export { STATUS_TOOL } from "./status.ts";
export { REPORT_TOOL } from "./report.ts";
export { TOOLS_SESSION, sessionSettings } from "./config.ts";
