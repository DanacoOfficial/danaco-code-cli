// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// Danaco Code — moduł agents/builtins-wiring.
//
// Odpowiedzialność: moduł udostępnia wbudowane typy agentów Explore i Plan narzędziu agenta jako
// definicje agentów: tłumaczy opis typu wbudowanego na kształt definicji agenta oraz rozwiązuje
// model dziedziczony z uwzględnieniem pułapu rodziny.
//
// Zależności: zestaw agentów wbudowanych i rozwiązywanie modelu z modułu agents/builtins; typy
// definicji agenta z modułu agents/shared-types.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { BUILTIN_AGENTS, resolveInheritedModel } from "./builtins.ts";
import type { BuiltinAgentType } from "./builtins.ts";
import type { AgentDefinition, DefinitionPermissionMode } from "./shared-types.ts";

/** Treść konfigurująca agenta wbudowanego Explore. */
const EXPLORE_PROMPT =
  "You are the Explore agent. Search the codebase read-only to locate files, symbols and references " +
  "that answer the request. Do not modify anything. Report concrete paths and line ranges.";

/** Treść konfigurująca agenta wbudowanego Plan. */
const PLAN_PROMPT =
  "You are the Plan agent. Explore the codebase read-only, then design a concrete, ordered plan that " +
  "another agent can execute. Do not modify files. Call out risks and the files each step touches.";

function builtinPermissionMode(agentType: string): DefinitionPermissionMode {
  return agentType === "Plan" ? "plan" : "default";
}

function builtinPrompt(agentType: string): string {
  return agentType === "Plan" ? PLAN_PROMPT : EXPLORE_PROMPT;
}

/**
 * Tłumaczy typ agenta wbudowanego na definicję agenta w kształcie oczekiwanym przez narzędzie agenta.
 *
 * @param builtin Typ agenta wbudowanego podlegający tłumaczeniu.
 * @returns Definicja agenta odpowiadająca typowi wbudowanemu.
 */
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

/**
 * Zwraca definicje agentów wbudowanych, o ile są włączone.
 *
 * @param enabled Wartość prawdziwa włącza udostępnienie definicji wbudowanych.
 * @returns Lista definicji agentów wbudowanych; lista pusta, gdy są wyłączone.
 */
function builtinDefinitions(enabled: boolean): AgentDefinition[] {
  return enabled ? BUILTIN_AGENTS.map(builtinToDefinition) : [];
}

/**
 * Rozwiązuje model definicji agenta. Dla wartości "inherit" przyjmowany jest model rodzica, lecz nie
 * wyższy niż pułap rodziny, o ile definicja ustawia ten pułap.
 *
 * @param definition Definicja agenta, dla której rozwiązywany jest model.
 * @param parentModelCode Model rodzica stosowany przy dziedziczeniu.
 * @param parentRanksAboveCap Wartość prawdziwa oznacza, że model rodzica jest wyższy niż pułap.
 * @returns Rozstrzygnięty skrót modelu dla definicji agenta.
 */
function resolveDefinitionModel(definition: AgentDefinition, parentModelCode: string, parentRanksAboveCap: boolean): string {
  const model = definition.model ?? "inherit";
  return resolveInheritedModel(model, parentModelCode, definition.modelInheritCap, parentRanksAboveCap);
}

export { EXPLORE_PROMPT, PLAN_PROMPT, builtinToDefinition, builtinDefinitions, resolveDefinitionModel };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
