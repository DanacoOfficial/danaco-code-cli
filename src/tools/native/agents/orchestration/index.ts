// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: index (składowa orkiestracji programu agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł zbiera definicje narzędzi orkiestracji w jedną kolekcję rejestrowalną
//   oraz reeksportuje funkcje i typy składowej orkiestracji używane przez pozostałe moduły programu
//   agents, stanowiąc jedyny publiczny punkt wejścia składowej orkiestracji.
// Zależności: typ `ToolDefinition` rdzenia narzędzi natywnych oraz definicje narzędzi, funkcje
//   i typy modułów `wait`, `workflow`, `barrier` i `ports`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { ToolDefinition } from "../../core/index.ts";
import { agentWait } from "./wait.ts";
import { agentWorkflow } from "./workflow.ts";

/** Kolekcja definicji narzędzi składowej orkiestracji udostępniana warstwie rejestrującej narzędzia natywne. */
const tools: readonly ToolDefinition[] = [agentWorkflow, agentWait];

export { tools, agentWorkflow, agentWait };
export { disarmSession } from "./barrier.ts";
export { AGENTS_SERVICE, EXECUTOR_SERVICE } from "./ports.ts";
export type { AgentRequest, AgentSnapshot, AgentState, AgentsPort, ExecutorPort } from "./ports.ts";

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
