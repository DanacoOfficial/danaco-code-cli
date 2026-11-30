// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: lsp/index (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł składa program analizy języka w jeden zestaw gotowy do
//   rejestracji: tworzy stan wspólny z pulą serwerów języka, buduje narzędzia agenta
//   oraz interfejs programowy dla innych programów, a także rejestruje zamknięcie puli
//   przy zakończeniu procesu. Moduł jest publicznym punktem wejścia programu analizy języka.
// Zależności: definicja narzędzia z sektora rdzenia, interfejs programowy i rejestr usługi
//   z modułu api, konstruktory narzędzi z modułów lsp-tool i search-tool oraz stan wspólny
//   z modułu workbench.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { ToolDefinition } from "../core/index.ts";
import { LSP_SERVICE, createLspApi, languageService } from "./api.ts";
import type { LspApi } from "./api.ts";
import { createLspTool } from "./lsp-tool.ts";
import { createSearchTool } from "./search-tool.ts";
import { LspRuntime } from "./workbench.ts";
import type { LspOptions } from "./workbench.ts";

/**
 * Zestaw wyników złożenia programu analizy języka. Pole `tools` zawiera narzędzia agenta, pole
 * `api` interfejs programowy udostępniany innym programom, a pole `runtime` stan wspólny z pulą
 * serwerów języka utrzymywaną między wywołaniami.
 */
interface LspProgram {
  tools: readonly ToolDefinition[];
  api: LspApi;
  runtime: LspRuntime;
}

/**
 * Składa program analizy języka z własnym stanem wspólnym i własną pulą serwerów języka.
 *
 * @param options Zależności wymienialne w testach, w tym sposób uruchamiania serwera języka oraz
 *   wyszukiwanie programów; przy braku wartości stosowane są zależności produkcyjne.
 * @returns Zestaw narzędzi agenta, interfejsu programowego oraz stanu wspólnego programu.
 */
function createLsp(options: LspOptions = {}): LspProgram {
  const runtime = new LspRuntime(options);
  return { tools: [createLspTool(runtime), createSearchTool(runtime)], api: createLspApi(runtime), runtime };
}

const program = createLsp();
process.once("exit", () => program.runtime.shutdown());

/** Niezmienna tablica definicji narzędzi programu `lsp`. */
const tools: readonly ToolDefinition[] = program.tools;

const api: LspApi = program.api;

export { tools, api, createLsp, languageService, LSP_SERVICE };
export type { LspProgram, LspOptions };
export type * from "./api.ts";

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
