// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: web/index (program web narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł gromadzi i udostępnia zestaw definicji narzędzi sieciowych
//   programu web, obejmujący narzędzie pobierania zasobów oraz narzędzie wyszukiwania w
//   sieci, i przekazuje do nich wspólne zależności wykonawcze przyjmowane jako argument.
// Zależności: typ `ToolDefinition` z sektora współdzielonego narzędzi natywnych oraz
//   moduły `fetch` i `search` programu web.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
