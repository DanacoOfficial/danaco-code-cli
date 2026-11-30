// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: index (składowa debugowania programu agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł zbiera definicję narzędzia debugowania w kolekcję rejestrowalną oraz
//   reeksportuje funkcje, klasy i typy składowej debugowania używane przez pozostałe moduły programu
//   agents, stanowiąc jedyny publiczny punkt wejścia składowej debugowania.
// Zależności: typ `ToolDefinition` rdzenia narzędzi natywnych oraz definicja narzędzia, funkcje,
//   klasy i typy modułów `debug`, `types`, `session`, `loop`, `boundary`, `ledger` i `scope`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { ToolDefinition } from "../../core/index.ts";
import { agentDebug } from "./debug.ts";

/** Kolekcja definicji narzędzi składowej debugowania udostępniana warstwie rejestrującej narzędzia natywne. */
const tools: readonly ToolDefinition[] = [agentDebug];

export { tools, agentDebug };
export { ALLOWED_TOOLS, MODEL_SERVICE } from "./types.ts";
export type { DebugModel, ModelRequest, ModelReply, ModelCall, DebugMessage, ToolSpec, TurnEndLock, TurnVerdict, CallResult, Finding, EditEntry, RunRecord, RunState } from "./types.ts";
export { DebugSession } from "./session.ts";
export { DebugLoop } from "./loop.ts";
export { Boundary } from "./boundary.ts";
export { Ledger } from "./ledger.ts";
export { establishScope, repositoryRoot } from "./scope.ts";

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
