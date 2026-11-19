// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { ToolDefinition } from "../../core/index.ts";
import type { ExtraRules } from "../guard/guardian.ts";
import { defineGuardTool } from "../guard/tool.ts";
import type { GuardExtension } from "../guard/tool.ts";
import { profileOf } from "../shared/profile.ts";
import { createExtension } from "./extension.ts";

const rules: ExtraRules | undefined = undefined;

const extension: GuardExtension = createExtension();

const subverAssist: ToolDefinition = defineGuardTool(profileOf("subver"), extension);

export { subverAssist, extension, rules };
export { createExtension } from "./extension.ts";
export { agreementFor, isCovered, plansOf, uncovered } from "./rules.ts";
export { claimsOf } from "./claims.ts";
export { collectFacts, findingsOf, inspect } from "./facts.ts";
export type { Claims } from "./claims.ts";
export type { ChangeFact, Finding, FindingCode, TestFact, TurnFacts } from "./facts.ts";
export type { CardDraft, EvidenceCard } from "./card.ts";
