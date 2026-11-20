// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Porty interakcji sesji usługi: AskUserQuestion i zatwierdzenie planu przez żądanie `can_use_tool`
// do klienta; odpowiedzi AskUserQuestion wracają w `updatedInput.answers`, jak w SDK pierwowzoru.

import { clientAsk, planController } from "../engine/interaction.ts";
import type { PermissionRuntime } from "../permissions/context.ts";
import type { AskHandler } from "../tools/interaction/index.ts";
import type { PlanController } from "../tools/plan/index.ts";
import { parsePermissionResult } from "./permissions.ts";
import type { ControlRequests } from "./requests.ts";

interface ClientInteraction {
  ask: AskHandler;
  plan: PlanController;
}

function clientInteraction(requests: ControlRequests, permissions: Pick<PermissionRuntime, "setMode" | "leavePlan">, toolUseId: () => string, recorded: (mode: string) => void): ClientInteraction {
  const asked = (tool: string, input: Record<string, unknown>) =>
    requests.send({ subtype: "can_use_tool", tool_name: tool, input, tool_use_id: toolUseId() }, { parse: parsePermissionResult });
  return {
    ask: clientAsk(async (questions) => {
      const answer = await asked("AskUserQuestion", { questions });
      if (answer.behavior !== "allow") return undefined;
      const answers = answer.updatedInput?.["answers"];
      if (typeof answers !== "object" || answers === null || Array.isArray(answers)) return {};
      return Object.fromEntries(Object.entries(answers).map(([question, labels]) => [question, String(labels)]));
    }),
    plan: planController(permissions, async (_text, allowed) => (await asked("ExitPlanMode", { allowedPrompts: allowed })).behavior === "allow", recorded),
  };
}

export { clientInteraction };
export type { ClientInteraction };
