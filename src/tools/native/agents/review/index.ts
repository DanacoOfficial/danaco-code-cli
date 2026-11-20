// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { ToolDefinition } from "../../core/index.ts";
import { agentHandback } from "./handback.ts";
import { agentMerge } from "./merge.ts";
import { agentReview } from "./review.ts";

const tools: readonly ToolDefinition[] = [agentHandback, agentReview, agentMerge];

export { tools, agentHandback, agentReview, agentMerge };
export { expectHandback, readHandback, NUMBER_VARIABLE } from "./handback.ts";
export type { HandbackRecord, AcceptedResult, HandbackStatus } from "./handback.ts";
export { AGENTS_SERVICE } from "./services.ts";
export type { AgentsService, AgentRecord, PanelRequest, PanelOutcome } from "./services.ts";
export { FINDINGS_SCHEMA, ITEMS } from "./checklist.ts";
export { buildVerdict, parseReport, verdictText } from "./verdict.ts";
export type { Verdict, ReviewerReport, MergedFinding, Finding } from "./verdict.ts";
