// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/verifier/index.ts
// Responsibility:   Moduł index.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
