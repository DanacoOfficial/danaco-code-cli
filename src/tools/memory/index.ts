// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { ToolDefinition, ToolRegistry } from "../tool.ts";
import { MEMORY_TOOLS, createMemoryListTool, createMemoryReadTool, createMemoryWriteTool } from "./memory-tools.ts";
import type { MemoryToolsDeps } from "./memory-tools.ts";

function memoryTools(deps: MemoryToolsDeps = {}): ToolDefinition[] {
  return [createMemoryListTool(deps), createMemoryReadTool(deps), createMemoryWriteTool(deps)];
}

function registerMemory(registry: ToolRegistry, deps: MemoryToolsDeps = {}): void {
  for (const tool of memoryTools(deps)) {
    const outcome = registry.register(tool);
    if (!outcome.ok) throw outcome.error;
  }
}

export { MEMORY_TOOLS, memoryTools, registerMemory };
export { MEMORY_LIST, MEMORY_READ, MEMORY_WRITE, createMemoryListTool, createMemoryReadTool, createMemoryWriteTool } from "./memory-tools.ts";
export type { StoreKind, MemoryStoreInfo, MemoryListEntry, MemoryListResult, MemoryReadResult, MemoryWriteResult, MemoryBackend, MemoryToolsDeps } from "./memory-tools.ts";
