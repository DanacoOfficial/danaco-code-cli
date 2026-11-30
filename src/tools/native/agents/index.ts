// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: index (program agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł zbiera definicje narzędzi programu agents w jedną kolekcję
//   przeznaczoną do rejestracji w Code CLI oraz reeksportuje usługę programową agentów
//   i typy współdzielone programu, stanowiąc jedyny publiczny punkt wejścia programu.
// Zależności: typ `ToolDefinition` rdzenia narzędzi natywnych oraz definicje narzędzi
//   i typy pochodzące z modułów `list`, `result`, `send`, `start`, `stop`, `api` i `common`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { ToolDefinition } from "../core/index.ts";
import { agentList } from "./list.ts";
import { agentResult } from "./result.ts";
import { agentSend } from "./send.ts";
import { agentStart } from "./start.ts";
import { agentStop } from "./stop.ts";

/**
 * Kolekcja definicji narzędzi programu agents udostępniana warstwie rejestrującej narzędzia
 * natywne. Kolejność pozycji ustala porządek prezentacji narzędzi, a lista jest niemodyfikowalna.
 */
const tools: readonly ToolDefinition[] = [agentStart, agentResult, agentSend, agentStop, agentList] as readonly ToolDefinition[];

export { tools };
export { agentsService } from "./api.ts";
export type { AgentWorkspace, AgentsCost, AgentsService, StartedAgent } from "./api.ts";
export { AGENT_POOL } from "./common.ts";
export type { AgentView, GitService, TasksService } from "./common.ts";
export type { StartInput } from "./start.ts";

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
