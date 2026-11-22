// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: punkt zbiorczy narzędzi Operatora programu sesji Code CLI.
// Odpowiedzialność: moduł zestawia definicje narzędzi SessionCost, SessionAudit i SessionPolicy w tablicę oraz ponownie
// eksportuje funkcje i typy kosztów, kontroli łańcucha audytu i przewidywania decyzji uprawnień.
// Zależności: moduł korzysta z rdzenia narzędzi oraz z modułów audit, chain, cost, ledger, policy i usage programu sesji.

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

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
