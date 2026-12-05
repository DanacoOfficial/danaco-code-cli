// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/bridge/tools.ts
// Responsibility:   Definicje narzędzi natywnych dla rejestru Code CLI i narzędzia nierejestrowane.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { EnvSource } from "@danaco-code-cli/config/index.ts";
import { BUILTIN_PLUGINS_DIRECTORY } from "../../plugins/discovery.ts";
import { ToolCatalog } from "../native/core/index.ts";
import type { ToolDefinition as NativeDefinition } from "../native/core/index.ts";
import { createRegistry } from "../native/index.ts";
import type { ToolDefinition } from "../tool.ts";
import { childResult } from "../bindings/agents/listing.ts";
import { adaptNativeTool } from "./contract.ts";
import { prototypeCall, withPrototypeFields } from "./prototype-fields.ts";
import type { Submit } from "./contract.ts";
import { nativeSessions } from "./session.ts";
import type { NativeSessions } from "./session.ts";

const NATIVE_PLUGINS_DIRECTORY = BUILTIN_PLUGINS_DIRECTORY;

/** Narzędzia natywne pominięte w rejestrze: nazwa i powód. */
const NATIVE_WITHHELD: Readonly<Record<string, string>> = {};

/** Okna Operatora bez znacznika `operator` w `tool.json`: każde polecenie wymaga roli Operatora. */
const OPERATOR_WINDOWS: readonly string[] = ["SubcorAssist", "SubpromAssist", "SubverAssist"];

/** Narzędzie Operatora nie jest oferowane modelowi. */
function operatorOnly(tool: NativeDefinition): boolean {
  return tool.operator === true || OPERATOR_WINDOWS.includes(tool.name);
}

function operatorCommands(tool: NativeDefinition): string[] {
  return Object.entries(tool.commands?.entries ?? {})
    .filter(([, entry]) => entry.operator === true)
    .map(([name]) => name);
}

/** `loaded`: pluginy załadowane przez Code CLI. */
function offeredNativeTools(env: EnvSource, loaded?: ReadonlySet<string>): { catalog: ToolCatalog; tools: NativeDefinition[] } {
  const registry = createRegistry(env);
  const catalog = new ToolCatalog(registry);
  const tools = registry.list().filter((tool) => !Object.hasOwn(NATIVE_WITHHELD, tool.name) && !operatorOnly(tool) && (loaded === undefined || loaded.has(catalog.plugin(tool.name))));
  return { catalog, tools };
}

const NATIVE_DEFINITIONS = new WeakSet<ToolDefinition>();

function isNativeTool(tool: ToolDefinition): boolean {
  return NATIVE_DEFINITIONS.has(tool);
}

function nativeToolDefinitions(env: EnvSource, sessions: NativeSessions = nativeSessions): ToolDefinition[] {
  const { catalog, tools } = offeredNativeTools(env);
  // Dostosowanie wyniku rejestruje się bez oczekiwania po przyjęciu wywołania, więc wyprzedza każde zdarzenie wyniku.
  const submit: Submit = (name, input, context) => {
    const session = sessions.for(context);
    const prepared = prototypeCall(name, input, context.env);
    const receipt = session.native.submit(name, prepared.input);
    if (prepared.adaptation !== undefined && receipt.accepted && receipt.id !== null) session.expect(receipt.id, prepared.adaptation);
    return receipt;
  };
  return tools.map((tool) => {
    const definition = withChildAgents(withPrototypeFields(adaptNativeTool(tool, catalog.short(tool), submit)));
    NATIVE_DEFINITIONS.add(definition);
    return definition;
  });
}

/** AgentResult z numerem `sub-N` czyta magazyn agentów Code CLI zamiast magazynu natywnego. */
function withChildAgents(tool: ToolDefinition): ToolDefinition {
  const run = tool.run;
  return { ...tool, run: (input, context) => childResult(tool.name, input, context) ?? run(input, context) };
}

export { NATIVE_PLUGINS_DIRECTORY, NATIVE_WITHHELD, OPERATOR_WINDOWS, isNativeTool, nativeToolDefinitions, offeredNativeTools, operatorCommands, operatorOnly };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
