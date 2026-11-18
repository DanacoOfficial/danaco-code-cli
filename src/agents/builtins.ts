// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wbudowanych typów agentów. Odpowiada za definicje agentów wbudowanych (Explore, Plan)
// oraz za rozwiązanie modelu dziedziczonego z pułapem rodziny, zgodnie z zachowaniem pierwowzoru.

import type { AgentSpec, IsolationMode, LaunchMode } from "./types.ts";

// --- Definicja wbudowanego typu agenta ---
/**
 * Szablon wbudowanego typu agenta: nazwa, kiedy użyć, odebrane grupy narzędzi, model (często
 * "inherit"), opcjonalny pułap rodziny modelu, pominięcie CLAUDE.md oraz flaga trybu tylko do odczytu.
 */
interface BuiltinAgentType {
  agentType: string;
  whenToUse: string;
  disallowedTools: string[];
  model: string;
  modelInheritCap?: string;
  omitClaudeMd: boolean;
  source: "built-in";
  readOnly: boolean;
}

/** Grupy narzędzi odbierane agentom tylko do odczytu: wszystko, co tworzy lub zmienia stan. */
const READ_ONLY_DISALLOWED: string[] = ["write", "edit", "create", "delete", "move", "copy", "shell_write"];

/** Wbudowany agent wyszukiwania: szybki, tylko do odczytu, model dziedziczony z pułapem do opus. */
const EXPLORE: BuiltinAgentType = {
  agentType: "Explore",
  whenToUse: "Fast read-only search agent for locating files, symbols and references across the codebase.",
  disallowedTools: READ_ONLY_DISALLOWED,
  model: "inherit",
  modelInheritCap: "opus",
  omitClaudeMd: true,
  source: "built-in",
  readOnly: true,
};

/** Wbudowany agent planowania: architekt tylko do odczytu, bez jakichkolwiek zmian w plikach. */
const PLAN: BuiltinAgentType = {
  agentType: "Plan",
  whenToUse: "Read-only architect that explores the codebase and designs an implementation plan.",
  disallowedTools: READ_ONLY_DISALLOWED,
  model: "inherit",
  omitClaudeMd: true,
  source: "built-in",
  readOnly: true,
};

/** Wszystkie wbudowane typy agentów. */
const BUILTIN_AGENTS: BuiltinAgentType[] = [EXPLORE, PLAN];

// --- Rozwiązanie modelu dziedziczonego ---
/**
 * Rozwiązuje model agenta. Dla "inherit" przyjmuje model rodzica, lecz gdy ustawiono pułap i rodzic
 * jest wyższy niż pułap, obniża do rodziny-pulapu; dla modelu wprost zwraca go bez zmian.
 */
function resolveInheritedModel(
  modelCode: string,
  parentModelCode: string,
  cap: string | undefined,
  parentRanksAboveCap: boolean,
): string {
  if (modelCode !== "inherit") return modelCode;
  if (cap !== undefined && parentRanksAboveCap) return cap;
  return parentModelCode;
}

// --- Budowa specyfikacji z wbudowanego typu ---
/** Buduje specyfikację agenta z wbudowanego typu, dokładając rolę, prompt i kontekst uruchomienia. */
function specFromBuiltin(
  builtin: BuiltinAgentType,
  prompt: string,
  launchMode: LaunchMode,
  isolation: IsolationMode,
): AgentSpec {
  return {
    role: builtin.agentType,
    modelCode: builtin.model,
    launchMode,
    isolation,
    source: builtin.source,
    disallowedTools: builtin.disallowedTools,
    omitClaudeMd: builtin.omitClaudeMd,
    whenToUse: builtin.whenToUse,
    prompt,
    ...(builtin.modelInheritCap !== undefined ? { modelInheritCap: builtin.modelInheritCap } : {}),
  };
}

export { EXPLORE, PLAN, BUILTIN_AGENTS, READ_ONLY_DISALLOWED, resolveInheritedModel, specFromBuiltin };
export type { BuiltinAgentType };
