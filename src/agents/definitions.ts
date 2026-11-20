// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Rejestr definicji agentów (wczytane z plików plus wbudowane), rozstrzyganie typu z normalizacją
// i wykryciem niejednoznaczności, bramka spawnu wpinająca hooki oraz grupa ustawień modułu A2.

import { defineGroup, readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";
import { resolveSpawn } from "./spawn.ts";
import type { SpawnDecision, SpawnHook } from "./spawn.ts";
import { builtinDefinitions } from "./builtins-wiring.ts";
import { loadDefinitions } from "./definition-loader.ts";
import type { SourceDir } from "./definition-loader.ts";
import type { AgentSource, AgentSpec, IsolationMode, LaunchMode } from "./types.ts";
import type { AgentDefinition, DefinitionRegistry, ObserverConfig, SpawnGate } from "./shared-types.ts";

const AGENT_DEFINITIONS = defineGroup("AGENT", {
  DEFINITIONS_DIRS: { kind: "list", fallback: [".danaco/agents"] },
  MEMORY_DIR: { kind: "optional" },
  BUILTINS_DISABLE: { kind: "boolean", fallback: false },
  OBSERVERS_ENABLE: { kind: "boolean", fallback: false },
  OBSERVER_TYPE: { kind: "optional" },
  OBSERVER_EVERY_TURNS: { kind: "number", fallback: 5 },
  PROGRESS_SUMMARIES: { kind: "boolean", fallback: false },
  PROGRESS_HISTORY_MAX: { kind: "number", fallback: 50 },
});

interface AgentDefinitionsConfig {
  definitionDirs: string[];
  memoryDir: string | undefined;
  builtinsEnabled: boolean;
  observers: ObserverConfig;
  progress: { enabled: boolean; historyMax: number };
}

function readAgentDefinitionsConfig(env?: EnvSource): AgentDefinitionsConfig {
  const values = readGroup(AGENT_DEFINITIONS, env);
  return {
    definitionDirs: values.DEFINITIONS_DIRS,
    memoryDir: values.MEMORY_DIR,
    builtinsEnabled: !values.BUILTINS_DISABLE,
    observers: { enabled: values.OBSERVERS_ENABLE, agentType: values.OBSERVER_TYPE ?? "", everyNTurns: values.OBSERVER_EVERY_TURNS },
    progress: { enabled: values.PROGRESS_SUMMARIES, historyMax: values.PROGRESS_HISTORY_MAX },
  };
}

// NFKC, małe litery, usunięcie białych znaków, łączników i podkreśleń — zgodnie z normalizacją pierwowzoru.
function normalizeAgentType(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/[\p{White_Space}\p{Pd}_]+/gu, "");
}

type ResolveOutcome =
  | { kind: "found"; definition: AgentDefinition }
  | { kind: "not_found"; available: string[] }
  | { kind: "ambiguous"; matches: string[]; available: string[] };

interface AgentRegistry extends DefinitionRegistry {
  resolveDetailed(agentType: string): ResolveOutcome;
}

// Przy powtórzonej nazwie wygrywa definicja podana wcześniej (projekt nad użytkownikiem nad wbudowaną).
function dedupeByName(definitions: readonly AgentDefinition[]): AgentDefinition[] {
  const byName = new Map<string, AgentDefinition>();
  for (const definition of definitions) if (!byName.has(definition.name)) byName.set(definition.name, definition);
  return [...byName.values()];
}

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

// Scala definicje wczytane z plików z wbudowanymi według przełącznika i buduje rejestr.
function buildRegistry(loaded: readonly AgentDefinition[], env?: EnvSource): AgentRegistry {
  const config = readAgentDefinitionsConfig(env);
  return createDefinitionRegistry([...loaded, ...builtinDefinitions(config.builtinsEnabled)], config.builtinsEnabled);
}

interface SpecOptions {
  launchMode: LaunchMode;
  isolation: IsolationMode;
  parentId?: string;
}

// Przenosi metadane definicji na specyfikację uruchomienia; zadaniem agenta jest taskPrompt.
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

function createSpawnGate(hooks: readonly SpawnHook[], isAborted: () => boolean): SpawnGate {
  return { evaluate: (spec: AgentSpec): SpawnDecision => resolveSpawn(spec, [...hooks], isAborted()) };
}

/** Wczytuje definicje z katalogów ustawień (źródło projektu) i scala z wbudowanymi w jeden rejestr. */
function loadDefinitionRegistry(env?: EnvSource): AgentRegistry {
  const config = readAgentDefinitionsConfig(env);
  const dirs: SourceDir[] = config.definitionDirs.map((dir) => ({ dir, source: "project" as AgentSource }));
  const loaded = loadDefinitions(dirs);
  return buildRegistry(loaded.definitions, env);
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
