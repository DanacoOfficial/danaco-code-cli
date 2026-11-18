// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Znaczniki cache_control w definicjach narzędzi: tylko na ostatniej definicji, nigdy na
// narzędziach z odroczonym ładowaniem, a przy symulacji proxy zdejmowane.

import type { CacheControl } from "../sdk/types.ts";

interface MarkableTool {
  name: string;
  description?: string;
  input_schema?: unknown;
  defer_loading?: boolean;
  cache_control?: CacheControl;
}

function canMarkTool(tool: MarkableTool): boolean {
  return tool.defer_loading !== true;
}

function markLastTool<T extends MarkableTool>(tools: readonly T[], control: CacheControl | undefined): T[] {
  const stripped = tools.map((tool) => {
    if (!("cache_control" in tool)) return tool;
    const { cache_control: _, ...rest } = tool;
    return rest as T;
  });
  if (control === undefined) return stripped;
  for (let index = stripped.length - 1; index >= 0; index--) {
    const tool = stripped[index]!;
    if (canMarkTool(tool)) {
      stripped[index] = { ...tool, cache_control: control };
      break;
    }
  }
  return stripped;
}

function stripToolMarkers<T extends MarkableTool>(tools: readonly T[]): T[] {
  return markLastTool(tools, undefined);
}

export { canMarkTool, markLastTool, stripToolMarkers };
export type { MarkableTool };
