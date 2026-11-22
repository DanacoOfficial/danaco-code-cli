// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: rejestr narzędzi podsystemu agentów Code CLI.
// Odpowiedzialność: moduł gromadzi i udostępnia definicje narzędzi obsługujących subagentów, zwrot
// pracy do agenta nadrzędnego, komunikację międzyagentową oraz zarządzanie zespołem ról, a ponadto
// reeksportuje publiczne typy oraz funkcje konfiguracji i magazynu stanu podsystemu.
// Zależności: moduł korzysta z konfiguracji ustawień agentów oraz ustawień zespołu, z rejestru
// definicji agentów i z modułów budujących poszczególne narzędzia.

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

/**
 * Buduje zestaw definicji narzędzi podsystemu agentów: uruchamianie subagentów, zwrot pracy do
 * agenta nadrzędnego, komunikację międzyagentową, narzędzia zespołu ról oraz sterowanie agentami w
 * tle. Ustawienia agentów i zespołu oraz rejestr definicji są odczytywane z przekazanego źródła
 * środowiska.
 *
 * @param env Źródło zmiennych środowiskowych, z którego odczytywane są ustawienia i rejestr definicji.
 * @returns Lista definicji narzędzi podsystemu agentów gotowa do rejestracji.
 */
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

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
