// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/meta/index.ts
// Responsibility:   Moduł index.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: tools/meta — rejestracja narzędzi pomocniczych.
 *
 * Odpowiedzialność: moduł buduje listę narzędzi pomocniczych i rejestruje je w rejestrze narzędzi;
 * błąd rejestracji jest zgłaszany jako wyjątek.
 *
 * Zależności: moduł korzysta z rejestru narzędzi oraz z modułu `tool-search`.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import type { ToolDefinition, ToolRegistry } from "../tool.ts";
import { META_TOOLS, createToolSearchTool } from "./tool-search.ts";
import type { ToolSearchDeps } from "./tool-search.ts";

/**
 * Buduje listę narzędzi pomocniczych.
 *
 * @param deps Zależności narzędzia ToolSearch.
 * @returns Lista definicji narzędzi.
 */
function metaTools(deps: ToolSearchDeps = {}): ToolDefinition[] {
  return [createToolSearchTool(deps)];
}

/**
 * Rejestruje narzędzia pomocnicze w rejestrze narzędzi.
 *
 * @param registry Rejestr narzędzi.
 * @param deps Zależności narzędzia ToolSearch.
 * @throws Error rejestracji, gdy rejestr odrzuci narzędzie.
 */
function registerMeta(registry: ToolRegistry, deps: ToolSearchDeps = {}): void {
  for (const tool of metaTools(deps)) {
    const outcome = registry.register(tool);
    if (!outcome.ok) throw outcome.error;
  }
}

export { META_TOOLS, metaTools, registerMeta };
export { TOOL_SEARCH, createToolSearchTool } from "./tool-search.ts";
export type { DeferredTool, FailedServer, ToolSearchDeps } from "./tool-search.ts";

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
