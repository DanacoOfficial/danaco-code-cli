// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł znaczników definicji narzędzi. Odpowiada za reguły pierwowzoru dotyczące pola
// cache_control w definicjach narzędzi: znacznik tylko na ostatniej definicji, zakaz
// znacznika na narzędziach z odroczonym ładowaniem i zdjęcie znaczników przy symulacji proxy.

import type { CacheControl } from "../sdk/types.ts";

// --- Definicja narzędzia widziana przez znaczniki ---
/** Definicja narzędzia z polami istotnymi dla znaczników cache. */
interface MarkableTool {
  name: string;
  description?: string;
  input_schema?: unknown;
  defer_loading?: boolean;
  cache_control?: CacheControl;
}

/** Czy narzędzie może nieść znacznik: odroczone ładowanie wyklucza cache_control. */
function canMarkTool(tool: MarkableTool): boolean {
  return tool.defer_loading !== true;
}

/**
 * Stawia znacznik na ostatniej definicji, która może go nieść; pozostałe definicje tracą
 * znaczniki, żeby lista narzędzi niosła najwyżej jeden znacznik na końcu prefiksu narzędzi.
 */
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

/** Zdejmuje wszystkie znaczniki z definicji narzędzi (symulacja proxy, caching wyłączony). */
function stripToolMarkers<T extends MarkableTool>(tools: readonly T[]): T[] {
  return markLastTool(tools, undefined);
}

export { canMarkTool, markLastTool, stripToolMarkers };
export type { MarkableTool };
