// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/web/index.ts
// Responsibility:   moduł gromadzi i udostępnia zestaw definicji narzędzi sieciowych programu web, obejmujący narzędzie pobierania zasobów oraz narzędzie wyszukiwania w sieci, i przekazuje do nich wspólne zależności wykonawcze przyjmowane jako argument.
// Dependencies:     typ `ToolDefinition` z sektora współdzielonego narzędzi natywnych oraz moduły `fetch` i `search` programu web.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { ToolDefinition } from "../core/index.ts";
import { fetchTool } from "./fetch.ts";
import type { WebDeps } from "./fetch.ts";
import { searchTool } from "./search.ts";

/**
 * Buduje definicje narzędzi sieciowych Code CLI: pobierania stron i wyszukiwania w sieci.
 *
 * @param deps Zależności wstrzykiwane do narzędzi; domyślnie brak.
 * @returns Tablica definicji narzędzi.
 */
function webTools(deps: WebDeps = {}): ToolDefinition[] {
  return [fetchTool(deps), searchTool(deps)];
}

/** Niezmienna tablica definicji narzędzi sieciowych zbudowanych z zależności domyślnych. */
const tools: readonly ToolDefinition[] = webTools();

export { tools, webTools };
export type { WebDeps };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
