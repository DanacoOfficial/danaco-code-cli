// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł agents/builtins.
//
// Odpowiedzialność: moduł definiuje agentów wbudowanych Explore oraz Plan wraz z zasadami
// dziedziczenia modelu ograniczonego pułapem rodziny oraz budową specyfikacji agenta wbudowanego.
//
// Zależności: typy AgentSpec, IsolationMode oraz LaunchMode z modułu agents/types.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import type { AgentSpec, IsolationMode, LaunchMode } from "./types.ts";

/**
 * Definicja typu agenta wbudowanego obejmująca jego nazwę, warunki użycia, narzędzia zakazane,
 * model, pułap dziedziczenia modelu, znacznik pominięcia konfiguracji projektowej, źródło oraz
 * znacznik trybu tylko do odczytu.
 */
interface BuiltinAgentType {
  agentType: string;
  whenToUse: string;
  disallowedTools: string[];
  model: string;
  modelInheritCap?: string;
  omitDanacoMd: boolean;
  source: "built-in";
  readOnly: boolean;
}

/** Lista narzędzi zakazanych agentom tylko do odczytu, obejmująca narzędzia tworzące lub zmieniające stan. */
const READ_ONLY_DISALLOWED: string[] = [
  "write",
  "edit",
  "create",
  "delete",
  "move",
  "copy",
  "shell_write",
];

/** Definicja agenta wbudowanego Explore, przeznaczonego do szybkiego wyszukiwania tylko do odczytu. */
const EXPLORE: BuiltinAgentType = {
  agentType: "Explore",
  whenToUse: "Fast read-only search agent for locating files and references.",
  disallowedTools: READ_ONLY_DISALLOWED,
  model: "inherit",
  modelInheritCap: "opus",
  omitDanacoMd: true,
  source: "built-in",
  readOnly: true,
};

/** Definicja agenta wbudowanego Plan, przeznaczonego do analizy tylko do odczytu i projektowania planu. */
const PLAN: BuiltinAgentType = {
  agentType: "Plan",
  whenToUse: "Read-only architect that explores the codebase and designs a plan.",
  disallowedTools: READ_ONLY_DISALLOWED,
  model: "inherit",
  omitDanacoMd: true,
  source: "built-in",
  readOnly: true,
};

/** Zestaw wszystkich dostępnych typów agentów wbudowanych. */
const BUILTIN_AGENTS: BuiltinAgentType[] = [EXPLORE, PLAN];

/**
 * Rozwiązuje model agenta na podstawie wartości modelu i modelu rodzica. Dla wartości "inherit"
 * przyjmowany jest model rodzica, lecz nie wyższy niż pułap rodziny, gdy pułap został ustawiony;
 * model podany wprost jest zwracany bez zmian.
 *
 * @param modelCode Wartość modelu agenta; wartość "inherit" uruchamia dziedziczenie.
 * @param parentModelCode Model rodzica stosowany przy dziedziczeniu.
 * @param cap Opcjonalny pułap modelu rodziny.
 * @param parentRanksAboveCap Wartość prawdziwa oznacza, że model rodzica jest wyższy niż pułap.
 * @returns Rozstrzygnięty skrót modelu agenta.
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

/**
 * Buduje specyfikację agenta na podstawie definicji agenta wbudowanego oraz parametrów uruchomienia.
 *
 * @param builtin Definicja typu agenta wbudowanego.
 * @param prompt Treść przekazywana agentowi.
 * @param launchMode Tryb uruchomienia agenta.
 * @param isolation Tryb izolacji wykonania agenta.
 * @returns Specyfikacja agenta zgodna z definicją wbudowaną.
 */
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
    omitDanacoMd: builtin.omitDanacoMd,
    whenToUse: builtin.whenToUse,
    prompt,
    ...(builtin.modelInheritCap !== undefined ? { modelInheritCap: builtin.modelInheritCap } : {}),
  };
}

export {
  EXPLORE,
  PLAN,
  BUILTIN_AGENTS,
  READ_ONLY_DISALLOWED,
  resolveInheritedModel,
  specFromBuiltin,
};
export type { BuiltinAgentType };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
