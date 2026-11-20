// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Udostępnienie wbudowanych typów Explore i Plan narzędziu Agent jako definicji agentów. Moduł
// tłumaczy opis z builtins.ts na kształt AgentDefinition i wylicza model dziedziczony z pułapem.

import { BUILTIN_AGENTS, resolveInheritedModel } from "./builtins.ts";
import type { BuiltinAgentType } from "./builtins.ts";
import type { AgentDefinition, DefinitionPermissionMode } from "./shared-types.ts";

const EXPLORE_PROMPT =
  "You are the Explore agent. Search the codebase read-only to locate files, symbols and references " +
  "that answer the request. Do not modify anything. Report concrete paths and line ranges.";

const PLAN_PROMPT =
  "You are the Plan agent. Explore the codebase read-only, then design a concrete, ordered plan that " +
  "another agent can execute. Do not modify files. Call out risks and the files each step touches.";

function builtinPermissionMode(agentType: string): DefinitionPermissionMode {
  return agentType === "Plan" ? "plan" : "default";
}

function builtinPrompt(agentType: string): string {
  return agentType === "Plan" ? PLAN_PROMPT : EXPLORE_PROMPT;
}

function builtinToDefinition(builtin: BuiltinAgentType): AgentDefinition {
  return {
    name: builtin.agentType,
    description: builtin.whenToUse,
    source: builtin.source,
    disallowedTools: builtin.disallowedTools,
    model: builtin.model,
    permissionMode: builtinPermissionMode(builtin.agentType),
    omitDanacoMd: builtin.omitDanacoMd,
    prompt: builtinPrompt(builtin.agentType),
    ...(builtin.modelInheritCap !== undefined ? { modelInheritCap: builtin.modelInheritCap } : {}),
  };
}

function builtinDefinitions(enabled: boolean): AgentDefinition[] {
  return enabled ? BUILTIN_AGENTS.map(builtinToDefinition) : [];
}

// Dla wartości "inherit" przyjmowany jest model rodzica, nie wyższy niż pułap rodziny, o ile definicja go ustawia.
function resolveDefinitionModel(definition: AgentDefinition, parentModelCode: string, parentRanksAboveCap: boolean): string {
  const model = definition.model ?? "inherit";
  return resolveInheritedModel(model, parentModelCode, definition.modelInheritCap, parentRanksAboveCap);
}

export { EXPLORE_PROMPT, PLAN_PROMPT, builtinToDefinition, builtinDefinitions, resolveDefinitionModel };
