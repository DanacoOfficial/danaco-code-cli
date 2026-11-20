// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import type { ToolDefinition } from "../core/index.ts";
import { LSP_SERVICE, createLspApi, languageService } from "./api.ts";
import type { LspApi } from "./api.ts";
import { createLspTool } from "./lsp-tool.ts";
import { createSearchTool } from "./search-tool.ts";
import { LspRuntime } from "./workbench.ts";
import type { LspOptions } from "./workbench.ts";

interface LspProgram {
  tools: readonly ToolDefinition[];
  api: LspApi;
  runtime: LspRuntime;
}

/** Składa program z własną pulą serwerów języka. */
function createLsp(options: LspOptions = {}): LspProgram {
  const runtime = new LspRuntime(options);
  return { tools: [createLspTool(runtime), createSearchTool(runtime)], api: createLspApi(runtime), runtime };
}

const program = createLsp();
process.once("exit", () => program.runtime.shutdown());

const tools: readonly ToolDefinition[] = program.tools;

const api: LspApi = program.api;

export { tools, api, createLsp, languageService, LSP_SERVICE };
export type { LspProgram, LspOptions };
export type * from "./api.ts";
