// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: remote/index (program remote, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł eksportuje narzędzie wyboru celu wykonania oraz usługę wyboru celu, którą sesja
//   przekazuje wykonawcy jako cel narzędzi.
// Zależności: definicja narzędzia z modułu target-tool i wybór celu z modułu selection.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { ToolDefinition } from "../core/index.ts";
import { SELECTION_SERVICE, sessionTarget } from "./target-tool.ts";

/** Uporządkowany zbiór narzędzi programu remote. */
const tools: readonly ToolDefinition[] = [sessionTarget];

export { tools, sessionTarget, SELECTION_SERVICE };
export { ENV_NAME, LOCAL_NAME, TargetSelection, hostOf } from "./selection.ts";
export type { RegisteredTarget, SelectionOptions, TargetInfo, TargetSpec } from "./selection.ts";

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
