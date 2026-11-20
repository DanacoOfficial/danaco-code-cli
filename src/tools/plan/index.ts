// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { ToolDefinition, ToolRegistry } from "../tool.ts";
import { PLAN_TOOLS, createEnterPlanModeTool, createExitPlanModeTool } from "./plan-tools.ts";
import type { PlanToolsDeps } from "./plan-tools.ts";

function planTools(deps: PlanToolsDeps = {}): ToolDefinition[] {
  return [createEnterPlanModeTool(deps), createExitPlanModeTool(deps)];
}

function registerPlan(registry: ToolRegistry, deps: PlanToolsDeps = {}): void {
  for (const tool of planTools(deps)) {
    const outcome = registry.register(tool);
    if (!outcome.ok) throw outcome.error;
  }
}

export { PLAN_TOOLS, planTools, registerPlan };
export { ENTER_PLAN_MODE, EXIT_PLAN_MODE, createEnterPlanModeTool, createExitPlanModeTool } from "./plan-tools.ts";
export type { AllowedPrompt, PlanTransition, PlanController, PlanToolsDeps } from "./plan-tools.ts";
