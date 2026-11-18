// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł zbiorczy agentów w tle: definicje narzędzi i ich rejestracja.

import type { EnvSource } from "../../config/index.ts";
import type { ToolDefinition, ToolRegistry } from "../tool.ts";
import { readAgentsSettings } from "./config.ts";
import type { AgentsSettings } from "./config.ts";
import { agentListTool } from "./list.ts";
import { agentResultTool } from "./result.ts";
import { agentSendTool } from "./send.ts";
import { agentStartTool } from "./start.ts";
import { agentStopTool } from "./stop.ts";

// --- Definicje i rejestracja ---
/** Definicje z ustawień. */
function agentsTools(settings: AgentsSettings): ToolDefinition[] {
  return [agentStartTool(settings), agentResultTool(settings), agentSendTool(settings), agentStopTool(settings), agentListTool(settings)];
}

/** Definicje ze środowiska. */
function agentsToolsFromEnv(env: EnvSource): ToolDefinition[] {
  return agentsTools(readAgentsSettings(env));
}

/** Definicje domyślne. */
const AGENTS_TOOLS: ToolDefinition[] = agentsToolsFromEnv({});

/** Rejestruje narzędzia. */
function registerAgents(registry: ToolRegistry, tools: ToolDefinition[] = AGENTS_TOOLS): string[] {
  const failed: string[] = [];
  for (const tool of tools) if (!registry.register(tool).ok) failed.push(tool.name);
  return failed;
}

export { AGENTS_TOOLS, agentsTools, agentsToolsFromEnv, registerAgents };
export { TOOLS_AGENTS, readAgentsSettings } from "./config.ts";
export type { AgentsSettings } from "./config.ts";
export { AgentStore } from "./store.ts";
export type { AgentRecord, AgentState } from "./store.ts";
export type { AgentResultData } from "./result.ts";
export type { StartParameters } from "./start.ts";
export type { ResultLink } from "./views.ts";
