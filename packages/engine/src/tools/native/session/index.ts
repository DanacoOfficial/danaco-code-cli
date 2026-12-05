// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/session/index.ts
// Responsibility:   moduł pełni rolę publicznego punktu zbiorczego programu sesji; udostępnia definicje narzędzi Report oraz Status jako jednolitą, niezmienną listę gotową do rejestracji przez gospodarza narzędzi oraz reeksportuje typy opisujące wymianę danych z innymi programami. Moduł nie realizuje logiki dziedzinowej ani nie wywołuje efektów ubocznych.
// Dependencies:     definicje narzędzi z modułów report oraz status, a także kontrakt ToolDefinition udostępniany przez rdzeń sektora narzędzi natywnych.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { ToolDefinition } from "../core/index.ts";
import { report } from "./report.ts";
import { status } from "./status.ts";

/**
 * Niezmienna lista definicji narzędzi udostępnianych przez program sesji. Lista obejmuje
 * narzędzie Report, składające raport sesji, oraz narzędzie Status, prezentujące pulpit
 * sesji, i jest przeznaczona do rejestracji w gospodarzu narzędzi natywnych.
 */
const tools: readonly ToolDefinition[] = [report, status];

export { tools, report, status };
export type { TaskEntry, TasksReader, AgentEntry, AgentsReader, EvidenceEntry, VerifyReader, RevisionEntry, GitReader, BudgetEntry, CostReader } from "./services.ts";
export type { StatusSnapshot, Section } from "./status-build.ts";
export type { Report } from "./report-build.ts";

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
