// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: files/delete/index (program files, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł gromadzi i udostępnia publiczną definicję narzędzia usuwania plików
//   programu files na potrzeby rejestru zbiorczego oraz reeksportuje powiązane typy ładunku
//   i ograniczeń usuwania.
// Zależności: typ `ToolDefinition` z sektora rdzenia narzędzi oraz moduły `delete` i `targets`
//   tego podkatalogu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { ToolDefinition } from "../../core/index.ts";
import { deleteTool } from "./delete.ts";

/** Zbiór publicznych definicji narzędzi usuwania programu files przekazywany rejestrowi zbiorczemu narzędzi. */
const tools: readonly ToolDefinition[] = [deleteTool];

export { tools, deleteTool };
export type { DeletePayload } from "./delete.ts";
export type { Target, DeleteLimits } from "./targets.ts";

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
