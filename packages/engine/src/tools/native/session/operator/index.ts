// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/session/operator/index.ts
// Responsibility:   moduł zestawia definicje narzędzi SessionCost, SessionAudit i SessionPolicy w tablicę oraz ponownie eksportuje funkcje i typy kosztów, kontroli łańcucha audytu i przewidywania decyzji uprawnień.
// Dependencies:     moduł korzysta z rdzenia narzędzi oraz z modułów audit, chain, cost, ledger, policy i usage programu sesji.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { ToolDefinition } from "../../core/index.ts";
import { sessionAudit } from "./audit.ts";
import { sessionCost } from "./cost.ts";
import { sessionPolicy } from "./policy.ts";

/** Narzędzia Operatora programu `session` dla rejestru zbiorczego. */
const tools: readonly ToolDefinition[] = [sessionCost, sessionAudit, sessionPolicy];

export { tools, sessionCost, sessionAudit, sessionPolicy };
export { sessionBudget } from "./cost.ts";
export type { SessionBudget } from "./cost.ts";
export type { UsageSource, UsageRecord, ModelPrice, CostLimits } from "./usage.ts";
export type { CostReport, LimitRow, LimitState } from "./ledger.ts";
export { inspectChain, extractDenials, findAnomalies } from "./chain.ts";
export type { Anchor, Anomaly, AuditEntry, ChainReport, Denial } from "./chain.ts";
export { predict } from "./policy.ts";
export type { ToolCatalog, HookPreview, HookFinding, PermissionPreview, PlannedCall, Prediction, Verdict } from "./policy.ts";

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
