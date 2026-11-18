// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Punkt wejścia podsystemu vm. Odpowiada za złożenie narzędzi VmCatalog i Vm<Pula><Operacja>
// z katalogu pul, wykaz widoczny w przydziale maszyn oraz rejestrację w rejestrze narzędzi.

import type { EnvSource } from "../../config/index.ts";
import { ok } from "../../shared/index.ts";
import type { Result } from "../../shared/index.ts";
import type { ToolDefinition, ToolError, ToolRegistry } from "../tool.ts";
import { buildCatalogTool, CATALOG_TOOL } from "./catalog.ts";
import { readVmSettings, vmRuntime } from "./config.ts";
import { buildPoolTools } from "./factory.ts";
import { POOLS, toolName, OPERATIONS } from "./names.ts";
import { allowedPools } from "./zones.ts";

// --- Budowa narzędzi ---
/**
 * Buduje wszystkie narzędzia podsystemu: VmCatalog, potem narzędzia pul w kolejności katalogu.
 * Przekazane środowisko wyznacza tylko limity schematów wejścia; wykonanie czyta kontekst.
 */
function buildVmTools(env: EnvSource): ToolDefinition[] {
  return [buildCatalogTool(), ...buildPoolTools(readVmSettings(env))];
}

/**
 * Narzędzia widoczne w przydziale maszyn profilu: VmCatalog oraz narzędzia pul objętych
 * przydziałem (plik DANACO_ASSIGNMENT czytany przy każdym wywołaniu).
 */
function visibleVmTools(env: EnvSource, tools: ToolDefinition[] = buildVmTools(env)): ToolDefinition[] {
  const visible = new Set<string>([CATALOG_TOOL]);
  for (const pool of allowedPools(env, POOLS)) for (const operation of OPERATIONS[pool]) visible.add(toolName(pool, operation));
  return tools.filter((tool) => visible.has(tool.name));
}

/** Narzędzia podsystemu vm ze schematami o domyślnych limitach grupy TOOLS_VM. */
const VM_TOOLS: ToolDefinition[] = buildVmTools({});

// --- Rejestracja ---
/** Rejestruje narzędzia podsystemu w rejestrze; pierwsza kolizja nazwy przerywa i zwraca błąd. */
function registerVm(registry: ToolRegistry, tools: ToolDefinition[] = VM_TOOLS): Result<void, ToolError> {
  for (const tool of tools) {
    const result = registry.register(tool);
    if (!result.ok) return result;
  }
  return ok(undefined);
}

export { VM_TOOLS, vmRuntime, buildVmTools, visibleVmTools, registerVm };
export { TOOLS_VM, readVmSettings } from "./config.ts";
export { POOLS, OPERATIONS, toolName } from "./names.ts";
export { CATALOG_TOOL } from "./catalog.ts";
export type { VmSettings } from "./config.ts";
export type { Pool, Operation } from "./names.ts";
export type { VmRuntime, Call, Outcome } from "./types.ts";
