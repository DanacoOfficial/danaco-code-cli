// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Agenci wbudowani (Explore i Plan); model dziedziczony ma pułap rodziny, jak w oryginale.

import type { AgentSpec, IsolationMode, LaunchMode } from "./types.ts";

interface BuiltinAgentType {
  agentType: string;
  whenToUse: string;
  disallowedTools: string[];
  model: string;
  modelInheritCap?: string;
  omitDanacoMd: boolean;
  source: "built-in";
  readOnly: boolean;
}

/** Agentom tylko do odczytu odbieramy każde narzędzie, które tworzy lub zmienia stan. */
const READ_ONLY_DISALLOWED: string[] = [
  "write",
  "edit",
  "create",
  "delete",
  "move",
  "copy",
  "shell_write",
];

const EXPLORE: BuiltinAgentType = {
  agentType: "Explore",
  whenToUse: "Fast read-only search agent for locating files and references.",
  disallowedTools: READ_ONLY_DISALLOWED,
  model: "inherit",
  modelInheritCap: "opus",
  omitDanacoMd: true,
  source: "built-in",
  readOnly: true,
};

const PLAN: BuiltinAgentType = {
  agentType: "Plan",
  whenToUse: "Read-only architect that explores the codebase and designs a plan.",
  disallowedTools: READ_ONLY_DISALLOWED,
  model: "inherit",
  omitDanacoMd: true,
  source: "built-in",
  readOnly: true,
};

const BUILTIN_AGENTS: BuiltinAgentType[] = [EXPLORE, PLAN];

/**
 * Dla "inherit" bierzemy model rodzica, ale nie wyższy niż pułap rodziny, gdy go ustawiono.
 * Model podany wprost zwracamy bez zmian.
 */
function resolveInheritedModel(
  modelCode: string,
  parentModelCode: string,
  cap: string | undefined,
  parentRanksAboveCap: boolean,
): string {
  if (modelCode !== "inherit") return modelCode;
  if (cap !== undefined && parentRanksAboveCap) return cap;
  return parentModelCode;
}

function specFromBuiltin(
  builtin: BuiltinAgentType,
  prompt: string,
  launchMode: LaunchMode,
  isolation: IsolationMode,
): AgentSpec {
  return {
    role: builtin.agentType,
    modelCode: builtin.model,
    launchMode,
    isolation,
    source: builtin.source,
    disallowedTools: builtin.disallowedTools,
    omitDanacoMd: builtin.omitDanacoMd,
    whenToUse: builtin.whenToUse,
    prompt,
    ...(builtin.modelInheritCap !== undefined ? { modelInheritCap: builtin.modelInheritCap } : {}),
  };
}

export {
  EXPLORE,
  PLAN,
  BUILTIN_AGENTS,
  READ_ONLY_DISALLOWED,
  resolveInheritedModel,
  specFromBuiltin,
};
export type { BuiltinAgentType };
