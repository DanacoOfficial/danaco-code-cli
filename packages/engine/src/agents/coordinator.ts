// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/agents/coordinator.ts
// Responsibility:   moduł konfiguruje tryb koordynatora jako element Code CLI: dołącza narzędzia koordynatora z uwzględnieniem listy zakazanej, dziedziczy model rodzica, nadaje pamięć zagnieżdżoną oraz wiąże bibliotekę ról z portem rozwiązującym role.
// Dependencies:     biblioteka ról z modułu agents/roles; typy konfiguracji i portów z modułu agents/shared-types.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { RoleLibrary } from "./roles.ts";
import type { AgentMemoryRef, CoordinatorConfig, RoleResolver, ToolClamp } from "./shared-types.ts";

/** To wartość modelu oznaczająca dziedziczenie modelu rodzica. */
const INHERIT_MODEL = "inherit";

/** To nazwa roli koordynatora stosowana przy tworzeniu pamięci i specyfikacji. */
const COORDINATOR_ROLE = "coordinator";

/** To domyślna konfiguracja koordynatora z trybem wyłączonym i pustym zestawem narzędzi dodatkowych. */
const DEFAULT_COORDINATOR_CONFIG: CoordinatorConfig = {
  enabled: false,
  extraTools: [],
  inheritModel: true,
  nestedMemory: false,
};

/** To plan narzędzi koordynatora: wynikowy zestaw narzędzi oraz lista narzędzi dodanych. */
interface CoordinatorToolPlan {
  tools: string[];
  added: string[];
}

/**
 * To kontekst koordynatora złożony z flagi włączenia, zestawu narzędzi, narzędzi dodanych, modelu
 * oraz opcjonalnego odwołania do pamięci.
 */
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

/**
 * Tworzy port rozwiązujący role na podstawie biblioteki ról.
 *
 * @param library Biblioteka ról, którą opakowuje port.
 * @returns Port udostępniający odczyt definicji roli oraz listę nazw ról.
 */
function roleResolverFrom(library: RoleLibrary): RoleResolver {
  return {
    get: (name) => library.get(name),
    names: () => library.list().map((role) => role.name),
  };
}

/**
 * Ustala zestaw narzędzi koordynatora, łącząc narzędzia bazowe z dodatkowymi i usuwając narzędzia
 * z listy zakazanej. Ograniczenie wyłącznie zawęża zestaw: narzędzie z listy zakazanej odpada także
 * z narzędzi dodatkowych koordynatora.
 *
 * @param baseTools Bazowy zestaw narzędzi.
 * @param config Konfiguracja koordynatora; przy trybie wyłączonym zwracany jest zestaw bazowy.
 * @param clamp Opcjonalne ograniczenie zawierające listę narzędzi zakazanych.
 * @returns Plan narzędzi z wynikowym zestawem oraz listą narzędzi dodanych.
 */
function resolveCoordinatorTools(baseTools: string[], config: CoordinatorConfig, clamp?: ToolClamp): CoordinatorToolPlan {
  if (!config.enabled) return { tools: dedupe(baseTools), added: [] };
  const disallowed = new Set(clamp?.disallowedTools ?? []);
  const base = new Set(baseTools);
  const tools = dedupe([...baseTools, ...config.extraTools]).filter((tool) => !disallowed.has(tool));
  const added = config.extraTools.filter((tool) => !disallowed.has(tool) && !base.has(tool));
  return { tools, added: dedupe(added) };
}

/**
 * Ustala model koordynatora, uwzględniając model żądany oraz dziedziczenie modelu rodzica.
 *
 * @param parentModel Model rodzica stosowany przy dziedziczeniu.
 * @param requestedModel Opcjonalny model żądany; wartość pusta lub dziedzicząca uruchamia dziedziczenie.
 * @param config Konfiguracja koordynatora decydująca o dziedziczeniu modelu.
 * @returns Rozstrzygnięty skrót modelu dla koordynatora.
 */
function resolveCoordinatorModel(parentModel: string, requestedModel: string | undefined, config: CoordinatorConfig): string {
  const requested = requestedModel ?? "";
  if (requested.length > 0 && requested !== INHERIT_MODEL) return requested;
  if (config.enabled && config.inheritModel) return parentModel;
  return requested;
}

/**
 * Ustala odwołanie do pamięci koordynatora, tworząc pamięć zagnieżdżoną, gdy jest ona włączona.
 *
 * @param config Konfiguracja koordynatora decydująca o pamięci zagnieżdżonej.
 * @param baseMemory Opcjonalne bazowe odwołanie do pamięci.
 * @returns Odwołanie do pamięci koordynatora albo wartość undefined, gdy pamięć nie jest określona.
 */
function coordinatorMemory(config: CoordinatorConfig, baseMemory?: AgentMemoryRef): AgentMemoryRef | undefined {
  if (!config.enabled || !config.nestedMemory) return baseMemory;
  return baseMemory ?? { store: COORDINATOR_ROLE, path: "agent-memory/" + COORDINATOR_ROLE };
}

/**
 * To zestaw wejściowy budowy kontekstu koordynatora: konfiguracja, narzędzia bazowe, ograniczenie,
 * model rodzica, model żądany oraz bazowe odwołanie do pamięci.
 */
interface CoordinatorInput {
  config?: CoordinatorConfig;
  baseTools: string[];
  clamp?: ToolClamp;
  parentModel: string;
  requestedModel?: string;
  baseMemory?: AgentMemoryRef;
}

/**
 * Buduje kompletny kontekst koordynatora na podstawie zestawu wejściowego.
 *
 * @param input Zestaw wejściowy budowy kontekstu; brak konfiguracji oznacza konfigurację domyślną.
 * @returns Kontekst koordynatora z rozstrzygniętym zestawem narzędzi, modelem oraz pamięcią.
 */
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
