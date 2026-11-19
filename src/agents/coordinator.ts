// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Tryb koordynatora jako moduł Code CLI (nie tylko hook /team): dokłada narzędzia koordynatora,
// dziedziczy model rodzica, nadaje pamięć zagnieżdżoną i wiąże RoleLibrary z portem RoleResolver.

import { RoleLibrary } from "./roles.ts";
import type { AgentMemoryRef, CoordinatorConfig, RoleResolver, ToolClamp } from "./shared-types.ts";

const INHERIT_MODEL = "inherit";

const COORDINATOR_ROLE = "coordinator";

const DEFAULT_COORDINATOR_CONFIG: CoordinatorConfig = {
  enabled: false,
  extraTools: [],
  inheritModel: true,
  nestedMemory: false,
};

interface CoordinatorToolPlan {
  tools: string[];
  added: string[];
}

interface CoordinatorContext {
  enabled: boolean;
  tools: string[];
  addedTools: string[];
  model: string;
  memory?: AgentMemoryRef;
}

function dedupe(values: string[]): string[] {
  return [...new Set(values)];
}

function roleResolverFrom(library: RoleLibrary): RoleResolver {
  return {
    get: (name) => library.get(name),
    names: () => library.list().map((role) => role.name),
  };
}

// Clamp tylko zawęża: narzędzie z listy zakazanej odpada także z dodatków koordynatora.
function resolveCoordinatorTools(baseTools: string[], config: CoordinatorConfig, clamp?: ToolClamp): CoordinatorToolPlan {
  if (!config.enabled) return { tools: dedupe(baseTools), added: [] };
  const disallowed = new Set(clamp?.disallowedTools ?? []);
  const base = new Set(baseTools);
  const tools = dedupe([...baseTools, ...config.extraTools]).filter((tool) => !disallowed.has(tool));
  const added = config.extraTools.filter((tool) => !disallowed.has(tool) && !base.has(tool));
  return { tools, added: dedupe(added) };
}

function resolveCoordinatorModel(parentModel: string, requestedModel: string | undefined, config: CoordinatorConfig): string {
  const requested = requestedModel ?? "";
  if (requested.length > 0 && requested !== INHERIT_MODEL) return requested;
  if (config.enabled && config.inheritModel) return parentModel;
  return requested;
}

function coordinatorMemory(config: CoordinatorConfig, baseMemory?: AgentMemoryRef): AgentMemoryRef | undefined {
  if (!config.enabled || !config.nestedMemory) return baseMemory;
  return baseMemory ?? { store: COORDINATOR_ROLE, path: "agent-memory/" + COORDINATOR_ROLE };
}

interface CoordinatorInput {
  config?: CoordinatorConfig;
  baseTools: string[];
  clamp?: ToolClamp;
  parentModel: string;
  requestedModel?: string;
  baseMemory?: AgentMemoryRef;
}

function buildCoordinatorContext(input: CoordinatorInput): CoordinatorContext {
  const config = input.config ?? DEFAULT_COORDINATOR_CONFIG;
  const plan = resolveCoordinatorTools(input.baseTools, config, input.clamp);
  const memory = coordinatorMemory(config, input.baseMemory);
  const context: CoordinatorContext = {
    enabled: config.enabled,
    tools: plan.tools,
    addedTools: plan.added,
    model: resolveCoordinatorModel(input.parentModel, input.requestedModel, config),
  };
  return memory === undefined ? context : { ...context, memory };
}

export {
  COORDINATOR_ROLE,
  DEFAULT_COORDINATOR_CONFIG,
  INHERIT_MODEL,
  buildCoordinatorContext,
  coordinatorMemory,
  resolveCoordinatorModel,
  resolveCoordinatorTools,
  roleResolverFrom,
};
export type { CoordinatorContext, CoordinatorInput, CoordinatorToolPlan };
