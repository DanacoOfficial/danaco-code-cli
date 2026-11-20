// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Definicje narzędzi subagentów, zwrotu pracy, komunikacji i zespołu.

import type { EnvSource } from "../../config/index.ts";
import type { ToolDefinition } from "../tool.ts";
import { readAgentsSettings } from "./config.ts";
import { agentTool } from "./agent-tool.ts";
import { createAgentLauncher } from "./launcher.ts";
import { subagentHandbackTool } from "./handback.ts";
import { sendMessageTool } from "./send-message.ts";
import { teamTools } from "./team-tools.ts";
import { agentControlTool } from "./control.ts";
import { readTeamSettings } from "../../agents/team.ts";
import { loadDefinitionRegistry } from "../../agents/definitions.ts";

/** Narzędzia parytetu referencji: Agent, zwrot pracy, komunikacja, zespół i demon. */
function extraAgentsTools(env: EnvSource): ToolDefinition[] {
  const settings = readAgentsSettings(env);
  const team = readTeamSettings(env);
  return [
    agentTool(settings, { launcher: createAgentLauncher, definitions: loadDefinitionRegistry(env) }),
    subagentHandbackTool(settings),
    sendMessageTool(settings.MESSAGE_MAX_CHARS, team.BROADCAST_MAX),
    ...teamTools(),
    agentControlTool(settings),
  ];
}

export { extraAgentsTools };
export { TOOLS_AGENTS, readAgentsSettings } from "./config.ts";
export type { AgentsSettings } from "./config.ts";
export { AgentStore } from "./store.ts";
export type { AgentRecord, AgentState } from "./store.ts";
export type { AgentResultData } from "./result.ts";
export type { StartParameters } from "./start.ts";
export type { ResultLink } from "./views.ts";
