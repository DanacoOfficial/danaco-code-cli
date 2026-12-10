// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/agents/definitions.ts
// Responsibility:   moduł prowadzi rejestr definicji agentów — wczytanych z plików oraz wbudowanych — rozstrzyga typ agenta z normalizacją i wykryciem niejednoznaczności, buduje bramę uruchomienia wpinającą hooki oraz definiuje grupę ustawień sektora agentów.
// Dependencies:     definicja i odczyt grupy konfiguracji z modułu config; rozstrzyganie uruchomienia z modułu agents/spawn; definicje wbudowane oraz loader definicji; typy sektora agentów.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { defineGroup, readGroup } from "@danaco-code-cli/config/index.ts";
import type { EnvSource } from "@danaco-code-cli/config/index.ts";
import { resolveSpawn } from "./spawn.ts";
import type { SpawnDecision, SpawnHook } from "./spawn.ts";
import { builtinDefinitions } from "./builtins-wiring.ts";
import { loadDefinitions } from "./definition-loader.ts";
import type { SourceDir } from "./definition-loader.ts";
import type { AgentSource, AgentSpec, IsolationMode, LaunchMode } from "./types.ts";
import type { AgentDefinition, DefinitionRegistry, ObserverConfig, SpawnGate } from "./shared-types.ts";
import { bundledTemplatesDirectory, definitionFromTemplate, loadTemplates } from "./templates.ts";

/** To grupa konfiguracji definicji agentów: katalogi definicji, pamięć, włączenie wbudowanych, obserwatorzy oraz postęp. */
const AGENT_DEFINITIONS = defineGroup("AGENT", {
  DEFINITIONS_DIRS: { kind: "list", fallback: [".danaco/agents"] },
  TEMPLATES_DIRS: { kind: "list", fallback: [".danaco/templates"] },
  MEMORY_DIR: { kind: "optional" },
  BUILTINS_DISABLE: { kind: "boolean", fallback: false },
  OBSERVERS_ENABLE: { kind: "boolean", fallback: false },
  OBSERVER_TYPE: { kind: "optional" },
  OBSERVER_EVERY_TURNS: { kind: "number", fallback: 5 },
  PROGRESS_SUMMARIES: { kind: "boolean", fallback: false },
  PROGRESS_HISTORY_MAX: { kind: "number", fallback: 50 },
});

/** To rozpoznana konfiguracja definicji agentów: katalogi, katalog pamięci, włączenie wbudowanych, obserwatorzy oraz postęp. */
interface AgentDefinitionsConfig {
  definitionDirs: string[];
  templateDirs: string[];
  memoryDir: string | undefined;
  builtinsEnabled: boolean;
  observers: ObserverConfig;
  progress: { enabled: boolean; historyMax: number };
}

/**
 * Odczytuje i rozkłada konfigurację definicji agentów na postać używaną przez sektor agentów.
 *
 * @param env Opcjonalne źródło zmiennych konfiguracyjnych.
 * @returns Rozpoznana konfiguracja definicji agentów.
 */
function readAgentDefinitionsConfig(env?: EnvSource): AgentDefinitionsConfig {
  const values = readGroup(AGENT_DEFINITIONS, env);
  return {
    definitionDirs: values.DEFINITIONS_DIRS,
    templateDirs: values.TEMPLATES_DIRS,
    memoryDir: values.MEMORY_DIR,
    builtinsEnabled: !values.BUILTINS_DISABLE,
    observers: { enabled: values.OBSERVERS_ENABLE, agentType: values.OBSERVER_TYPE ?? "", everyNTurns: values.OBSERVER_EVERY_TURNS },
    progress: { enabled: values.PROGRESS_SUMMARIES, historyMax: values.PROGRESS_HISTORY_MAX },
  };
}

/**
 * Normalizuje typ agenta do postaci porównywalnej: stosuje normalizację NFKC, małe litery oraz
 * usuwa białe znaki, łączniki i podkreślenia.
 *
 * @param value Wartość typu agenta podlegająca normalizacji.
 * @returns Znormalizowana postać typu agenta.
 */
function normalizeAgentType(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/[\p{White_Space}\p{Pd}_]+/gu, "");
}

/** Wynik rozstrzygania typu agenta: znaleziono, nie znaleziono albo rozstrzygnięcie niejednoznaczne. */
type ResolveOutcome =
  | { kind: "found"; definition: AgentDefinition }
  | { kind: "not_found"; available: string[] }
  | { kind: "ambiguous"; matches: string[]; available: string[] };

/** To rejestr definicji agentów rozszerzony o szczegółowe rozstrzyganie typu agenta. */
interface AgentRegistry extends DefinitionRegistry {
  resolveDetailed(agentType: string): ResolveOutcome;
}

/**
 * Usuwa definicje o powtórzonych nazwach, zachowując definicję podaną wcześniej; dzięki temu
 * źródło projektu ma pierwszeństwo przed użytkownikiem, a użytkownik przed definicjami wbudowanymi.
 *
 * @param definitions Lista definicji agentów, potencjalnie z powtórzeniami nazw.
 * @returns Lista definicji bez powtórzeń nazw.
 */
function dedupeByName(definitions: readonly AgentDefinition[]): AgentDefinition[] {
  const byName = new Map<string, AgentDefinition>();
  for (const definition of definitions) if (!byName.has(definition.name)) byName.set(definition.name, definition);
  return [...byName.values()];
}

/**
 * Tworzy rejestr definicji agentów zapewniający rozstrzyganie typu dokładne oraz znormalizowane.
 *
 * @param definitions Lista definicji agentów.
 * @param builtinsOn Wartość prawdziwa oznacza, że definicje wbudowane są włączone.
 * @returns Rejestr definicji agentów.
 */
function createDefinitionRegistry(definitions: readonly AgentDefinition[], builtinsOn: boolean): AgentRegistry {
  const all = dedupeByName(definitions);
  const byName = new Map(all.map((definition) => [definition.name, definition]));
  const names = all.map((definition) => definition.name);
  function resolveDetailed(agentType: string): ResolveOutcome {
    const exact = byName.get(agentType);
    if (exact !== undefined) return { kind: "found", definition: exact };
    const target = normalizeAgentType(agentType);
    const matches = all.filter((definition) => normalizeAgentType(definition.name) === target);
    const first = matches[0];
    if (matches.length === 1 && first !== undefined) return { kind: "found", definition: first };
    if (matches.length > 1) return { kind: "ambiguous", matches: matches.map((definition) => definition.name), available: names };
    return { kind: "not_found", available: names };
  }
  return {
    resolve(agentType: string): AgentDefinition | undefined {
      const outcome = resolveDetailed(agentType);
      return outcome.kind === "found" ? outcome.definition : undefined;
    },
    list: () => all,
    builtinsEnabled: () => builtinsOn,
    resolveDetailed,
  };
}

/**
 * Scala definicje wczytane z plików z definicjami wbudowanymi zgodnie z przełącznikiem konfiguracji
 * i buduje rejestr definicji agentów.
 *
 * @param loaded Definicje wczytane z plików.
 * @param env Opcjonalne źródło zmiennych konfiguracyjnych.
 * @returns Rejestr definicji agentów.
 */
function buildRegistry(loaded: readonly AgentDefinition[], env?: EnvSource): AgentRegistry {
  const config = readAgentDefinitionsConfig(env);
  return createDefinitionRegistry([...loaded, ...builtinDefinitions(config.builtinsEnabled)], config.builtinsEnabled);
}

/** To opcje budowy specyfikacji z definicji: tryb uruchomienia, tryb izolacji oraz identyfikator rodzica. */
interface SpecOptions {
  launchMode: LaunchMode;
  isolation: IsolationMode;
  parentId?: string;
}

/**
 * Przenosi metadane definicji agenta na specyfikację uruchomienia, przyjmując treść zadania jako
 * treść konfigurującą agenta.
 *
 * @param definition Definicja agenta będąca źródłem metadanych.
 * @param taskPrompt Treść zadania przekazywana agentowi.
 * @param options Opcje budowy specyfikacji.
 * @returns Specyfikacja uruchomienia agenta zgodna z definicją.
 */
function specFromDefinition(definition: AgentDefinition, taskPrompt: string, options: SpecOptions): AgentSpec {
  return {
    role: definition.name,
    modelCode: definition.model ?? "inherit",
    launchMode: options.launchMode,
    isolation: options.isolation,
    whenToUse: definition.description,
    prompt: taskPrompt,
    source: definition.source,
    ...(definition.tools !== undefined ? { tools: definition.tools } : {}),
    ...(definition.disallowedTools !== undefined ? { disallowedTools: definition.disallowedTools } : {}),
    ...(definition.omitDanacoMd !== undefined ? { omitDanacoMd: definition.omitDanacoMd } : {}),
    ...(definition.effort !== undefined ? { effort: definition.effort } : {}),
    ...(definition.cacheTtl !== undefined ? { cacheTtl: definition.cacheTtl } : {}),
    ...(definition.modelInheritCap !== undefined ? { modelInheritCap: definition.modelInheritCap } : {}),
    ...(options.parentId !== undefined ? { parentId: options.parentId } : {}),
  };
}

/**
 * Tworzy bramę uruchomienia agentów opakowującą łańcuch hooków oraz sygnał przerwania.
 *
 * @param hooks Łańcuch hooków oceniających specyfikację uruchomienia.
 * @param isAborted Funkcja zwracająca znacznik przerwania uruchomienia.
 * @returns Brama uruchomienia udostępniająca ocenę specyfikacji.
 */
function createSpawnGate(hooks: readonly SpawnHook[], isAborted: () => boolean): SpawnGate {
  return { evaluate: (spec: AgentSpec): SpawnDecision => resolveSpawn(spec, [...hooks], isAborted()) };
}

/**
 * Wczytuje definicje agentów z katalogów ustawień oznaczonych jako źródło projektu i scala je
 * z definicjami wbudowanymi w jeden rejestr.
 *
 * @param env Opcjonalne źródło zmiennych konfiguracyjnych.
 * @returns Rejestr definicji agentów.
 * @remarks Metoda odczytuje definicje z systemu plików.
 */
function loadDefinitionRegistry(env?: EnvSource): AgentRegistry {
  const config = readAgentDefinitionsConfig(env);
  const dirs: SourceDir[] = config.definitionDirs.map((dir) => ({ dir, source: "project" as AgentSource }));
  const loaded = loadDefinitions(dirs);
  const templates = loadTemplates([bundledTemplatesDirectory(), ...config.templateDirs], env ?? {}).templates.map((template) => definitionFromTemplate(template));
  const fromFiles = new Set(loaded.definitions.map((definition) => definition.name));
  return buildRegistry([...templates.filter((definition) => !fromFiles.has(definition.name)), ...loaded.definitions], env);
}

export {
  AGENT_DEFINITIONS,
  readAgentDefinitionsConfig,
  normalizeAgentType,
  createDefinitionRegistry,
  buildRegistry,
  loadDefinitionRegistry,
  specFromDefinition,
  createSpawnGate,
};
export type { AgentDefinitionsConfig, AgentRegistry, ResolveOutcome, SpecOptions };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
