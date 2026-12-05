// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/plan/index.ts
// Responsibility:   Moduł index.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: tools/plan — rejestracja narzędzi planowania.
 *
 * Odpowiedzialność: moduł buduje listę narzędzi trybu planowania i rejestruje je w rejestrze
 * narzędzi; błąd rejestracji jest zgłaszany jako wyjątek.
 *
 * Zależności: moduł korzysta z rejestru narzędzi oraz z modułu `plan-tools`.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import type { ToolDefinition, ToolRegistry } from "../tool.ts";
import { PLAN_TOOLS, createEnterPlanModeTool, createExitPlanModeTool } from "./plan-tools.ts";
import type { PlanToolsDeps } from "./plan-tools.ts";

/**
 * Buduje listę narzędzi trybu planowania.
 *
 * @param deps Zależności narzędzi planowania.
 * @returns Lista definicji narzędzi.
 */
function planTools(deps: PlanToolsDeps = {}): ToolDefinition[] {
  return [createEnterPlanModeTool(deps), createExitPlanModeTool(deps)];
}

/**
 * Rejestruje narzędzia trybu planowania w rejestrze narzędzi.
 *
 * @param registry Rejestr narzędzi.
 * @param deps Zależności narzędzi planowania.
 * @throws Error rejestracji, gdy rejestr odrzuci narzędzie.
 */
function registerPlan(registry: ToolRegistry, deps: PlanToolsDeps = {}): void {
  for (const tool of planTools(deps)) {
    const outcome = registry.register(tool);
    if (!outcome.ok) throw outcome.error;
  }
}

export { PLAN_TOOLS, planTools, registerPlan };
export { ENTER_PLAN_MODE, EXIT_PLAN_MODE, createEnterPlanModeTool, createExitPlanModeTool } from "./plan-tools.ts";
export type { AllowedPrompt, PlanTransition, PlanController, PlanToolsDeps } from "./plan-tools.ts";

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
