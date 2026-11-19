// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Definicje narzędzi natywnych dla rejestru Code CLI i narzędzia nierejestrowane.

import { join } from "node:path";
import type { EnvSource } from "../../config/index.ts";
import { ToolCatalog } from "../native/core/index.ts";
import { createRegistry } from "../native/index.ts";
import type { ToolDefinition } from "../tool.ts";
import { adaptNativeTool } from "./contract.ts";
import type { Submit } from "./contract.ts";
import { nativeSessions } from "./session.ts";
import type { NativeSessions } from "./session.ts";

const NATIVE_PLUGINS_DIRECTORY = join(import.meta.dir, "..", "native", "plugins");

/** Narzędzia natywne pominięte w rejestrze: nazwa i powód. */
const NATIVE_WITHHELD: Readonly<Record<string, string>> = {};

const REMAINING_WITHHELD: Readonly<Record<string, string>> = {
  ListAgents: "alias dawnego portu AgentList; wykaz agentów sesji podaje natywne AgentList",
  TaskStop: "zmienia magazyn dawnego portu zadań; status cancelled ustawia natywne TaskUpdate",
};

function nativeToolDefinitions(env: EnvSource, sessions: NativeSessions = nativeSessions): ToolDefinition[] {
  const registry = createRegistry(env);
  const catalog = new ToolCatalog(registry);
  const submit: Submit = (name, input, context) => sessions.for(context).native.submit(name, input);
  return registry
    .list()
    .filter((tool) => !Object.hasOwn(NATIVE_WITHHELD, tool.name))
    .map((tool) => adaptNativeTool(tool, catalog.short(tool), submit));
}

export { NATIVE_PLUGINS_DIRECTORY, NATIVE_WITHHELD, REMAINING_WITHHELD, nativeToolDefinitions };
