// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Punkt wejścia podsystemu lsp. Odpowiada za tablicę definicji narzędzi Lsp i SearchCode,
// rejestrację w rejestrze narzędzi oraz ponowny eksport modułów podsystemu.

import type { ToolDefinition, ToolRegistry } from "../tool.ts";
import { createLspTool } from "./lsp-tool.ts";
import type { LspToolOptions } from "./lsp-tool.ts";
import { createSearchCodeTool } from "./search-tool.ts";

// --- Definicje narzędzi ---
/** Buduje oba narzędzia podsystemu ze wspólnymi opcjami (pula, wyszukiwanie poleceń). */
function createLspTools(options: LspToolOptions = {}): ToolDefinition[] {
  return [createLspTool(options), createSearchCodeTool(options)];
}

/** Narzędzia podsystemu lsp z domyślną wspólną pulą serwerów. */
const LSP_TOOLS: ToolDefinition[] = createLspTools();

/** Rejestruje narzędzia podsystemu w rejestrze; kolizja nazwy jest zgłaszana przez rejestr. */
function registerLsp(registry: ToolRegistry): void {
  for (const tool of LSP_TOOLS) registry.register(tool);
}

export { LSP_TOOLS, createLspTools, registerLsp };
export * from "./settings.ts";
export * from "./guard.ts";
export { isRegular, readText as readFileText } from "./files.ts";
export * from "./servers.ts";
export * from "./symbols-regex.ts";
export * from "./symbols-python.ts";
export * from "./symbols-index.ts";
export * from "./protocol.ts";
export * from "./client.ts";
export * from "./pool.ts";
export * from "./normalize.ts";
export * from "./operation.ts";
export * from "./render.ts";
export * from "./lsp-tool.ts";
export * from "./search-tool.ts";
