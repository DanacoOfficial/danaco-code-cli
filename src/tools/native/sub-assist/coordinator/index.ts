// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { ToolDefinition } from "../../core/index.ts";
import type { AssessHooks } from "../guard/assess.ts";
import type { ExtraRules } from "../guard/guardian.ts";
import { defineGuardTool } from "../guard/tool.ts";
import type { GuardExtension } from "../guard/tool.ts";
import { profileOf } from "../shared/profile.ts";
import { coordinatorBrief } from "./brief.ts";
import { coordinatorCommands } from "./commands.ts";
import { afterVerdict } from "./followup.ts";
import { createCoordinatorRules } from "./rules.ts";

const hooks: AssessHooks = { brief: coordinatorBrief, afterVerdict };

const extension: GuardExtension = { ...hooks, commands: coordinatorCommands(hooks) };

const rules: ExtraRules | undefined = createCoordinatorRules();

const subcorAssist: ToolDefinition = defineGuardTool(profileOf("subcor"), extension);

export { subcorAssist, extension, rules };
export { coordinatorBrief } from "./brief.ts";
export { REVIEW_QUESTION, coordinatorCommands } from "./commands.ts";
export { conflictsOf, conflictsWith } from "./conflicts.ts";
export type { Conflict } from "./conflicts.ts";
export { afterVerdict, conflictPlans, repeatPlans } from "./followup.ts";
export { processOverview, processText } from "./process.ts";
export type { ProcessOverview, ViolationCount } from "./process.ts";
export { GUARD_STATE, createCoordinatorRules } from "./rules.ts";
