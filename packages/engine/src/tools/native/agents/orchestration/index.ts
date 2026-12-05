// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/agents/orchestration/index.ts
// Responsibility:   moduł zbiera definicje narzędzi orkiestracji w jedną kolekcję rejestrowalną oraz reeksportuje funkcje i typy składowej orkiestracji używane przez pozostałe moduły programu agents, stanowiąc jedyny publiczny punkt wejścia składowej orkiestracji.
// Dependencies:     typ `ToolDefinition` rdzenia narzędzi natywnych oraz definicje narzędzi, funkcje i typy modułów `wait`, `workflow`, `barrier` i `ports`.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { ToolDefinition } from "../../core/index.ts";
import { agentWait } from "./wait.ts";
import { agentWorkflow } from "./workflow.ts";

/** Kolekcja definicji narzędzi składowej orkiestracji udostępniana warstwie rejestrującej narzędzia natywne. */
const tools: readonly ToolDefinition[] = [agentWorkflow, agentWait];

export { tools, agentWorkflow, agentWait };
export { disarmSession } from "./barrier.ts";
export { AGENTS_SERVICE, EXECUTOR_SERVICE } from "./ports.ts";
export type { AgentRequest, AgentSnapshot, AgentState, AgentsPort, ExecutorPort } from "./ports.ts";

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
