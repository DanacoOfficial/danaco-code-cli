// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: catalog-tools (sektor umiejętności Danaco Code).
// Odpowiedzialność: moduł udostępnia narzędzia modelu dla umiejętności —
//   wykaz, wyszukiwanie, dobór oraz propozycję. Wszystkie narzędzia działają
//   tylko do odczytu i operują na umiejętnościach włączonych; narzędzie
//   propozycji zwraca szkic bez tworzenia plików.
// Zależności: typy definicji narzędzia i schematu, moduł widoku oraz moduły
//   `loader` i `overrides` sektora umiejętności.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { JsonSchemaObject, ToolDefinition, ToolResult } from "../tools/tool.ts";
import { markdown, viewModel } from "../view/index.ts";
import type { Skill } from "./loader.ts";
import { overrideFor, resolveInvocation } from "./overrides.ts";
import type { SkillOverrides } from "./overrides.ts";

/**
 * Zwięzły opis umiejętności zwracany przez narzędzia modelu. Pola obejmują
 * nazwę, opis, opcjonalne warunki użycia i podpowiedź argumentu, listę
 * dozwolonych narzędzi, dostępność dla użytkownika i dla modelu oraz opcjonalną
 * nazwę narzędzia wbudowanego, z którym umiejętność jest związana.
 */
interface SkillSummary {
  name: string;
  description: string;
  whenToUse?: string;
  argumentHint?: string;
  allowedTools: string[];
  userInvocable: boolean;
  modelInvocable: boolean;
  tool?: string;
}

function textSchema(field: string, description: string): JsonSchemaObject {
  return { type: "object", properties: { [field]: { type: "string", description } }, required: [field], additionalProperties: false };
}

/**
 * Buduje zwięzły opis umiejętności, uzupełniając go o rozstrzygnięcie sposobu
 * wywołania wynikające z trybu umiejętności i pól nagłówka.
 *
 * @param skill Umiejętność poddawana podsumowaniu.
 * @param overrides Mapa trybów umiejętności albo wartość nieokreślona.
 * @returns Zwięzły opis umiejętności.
 */
function summarize(skill: Skill, overrides: SkillOverrides | undefined): SkillSummary {
  const invocation = resolveInvocation(skill, overrideFor(skill.name, overrides));
  return {
    name: skill.name,
    description: skill.description,
    allowedTools: skill.allowedTools,
    userInvocable: invocation.userInvocable,
    modelInvocable: invocation.modelInvocable,
    ...(skill.whenToUse !== undefined ? { whenToUse: skill.whenToUse } : {}),
    ...(skill.argumentHint !== undefined ? { argumentHint: skill.argumentHint } : {}),
    ...(skill.tool !== undefined ? { tool: skill.tool } : {}),
  };
}

/**
 * Wybiera umiejętności dostępne po uwzględnieniu trybów umiejętności.
 *
 * @param skills Zbiór umiejętności.
 * @param overrides Mapa trybów umiejętności albo wartość nieokreślona.
 * @returns Lista umiejętności dostępnych do wywołania.
 */
function enabledSkills(skills: readonly Skill[], overrides: SkillOverrides | undefined): Skill[] {
  return skills.filter((skill) => resolveInvocation(skill, overrideFor(skill.name, overrides)).enabled);
}

/** Skille narzędzi wbudowanych zajmują jeden wiersz z nazwami; ich opisy są w wykazie narzędzi. */
function renderSummaries(summaries: readonly SkillSummary[]): ToolResult {
  const lines = summaries.filter((item) => item.tool === undefined).map((item) => `- ${item.name}: ${item.description}`);
  const ofTools = summaries.filter((item) => item.tool !== undefined).map((item) => `${item.name} (${item.tool})`);
  if (ofTools.length > 0) lines.push(`Skills of built-in tools, delivered with the tool definition: ${ofTools.join(", ")}`);
  const text = summaries.length === 0 ? "No skills available." : lines.join("\n");
  return { view: viewModel(markdown(text)), text, data: { skills: summaries } };
}

/**
 * Buduje narzędzie wymieniające dostępne umiejętności wraz z metadanymi.
 *
 * @param skills Zbiór umiejętności.
 * @param overrides Mapa trybów umiejętności albo wartość nieokreślona.
 * @returns Definicja narzędzia wykazu umiejętności.
 */
function listSkillsTool(skills: readonly Skill[], overrides?: SkillOverrides): ToolDefinition {
  return {
    name: "ListSkills",
    description: "Lists the available skills with their metadata.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    sideEffects: "read",
    async run() {
      return renderSummaries(enabledSkills(skills, overrides).map((skill) => summarize(skill, overrides)));
    },
  };
}

function matches(skill: Skill, needle: string): boolean {
  const haystack = `${skill.name}\n${skill.description}\n${skill.whenToUse ?? ""}`.toLowerCase();
  return haystack.includes(needle);
}

/**
 * Buduje narzędzie wyszukujące umiejętności po nazwie, opisie i warunkach
 * użycia. Puste zapytanie nie dopasowuje żadnej umiejętności.
 *
 * @param skills Zbiór umiejętności.
 * @param overrides Mapa trybów umiejętności albo wartość nieokreślona.
 * @returns Definicja narzędzia wyszukiwania umiejętności.
 */
function searchSkillsTool(skills: readonly Skill[], overrides?: SkillOverrides): ToolDefinition {
  return {
    name: "SearchSkills",
    description: "Searches skills by name, description and when_to_use.",
    inputSchema: textSchema("query", "Text to look for in skill name and description."),
    sideEffects: "read",
    async run(input) {
      const query = (typeof input["query"] === "string" ? input["query"] : "").toLowerCase().trim();
      const found = enabledSkills(skills, overrides).filter((skill) => query !== "" && matches(skill, query));
      return renderSummaries(found.map((skill) => summarize(skill, overrides)));
    },
  };
}

function scoreSkill(skill: Skill, terms: readonly string[]): number {
  const haystack = `${skill.name} ${skill.description} ${skill.whenToUse ?? ""}`.toLowerCase();
  return terms.reduce((total, term) => (haystack.includes(term) ? total + 1 : total), 0);
}

/**
 * Buduje narzędzie dobierające umiejętności do opisu zadania. Opis zadania
 * zostaje rozbity na człony, a umiejętności uszeregowane malejąco według liczby
 * dopasowanych członów; zwracanych jest co najwyżej pięć pozycji o wyniku
 * dodatnim.
 *
 * @param skills Zbiór umiejętności.
 * @param overrides Mapa trybów umiejętności albo wartość nieokreślona.
 * @returns Definicja narzędzia doboru umiejętności.
 */
function suggestSkillsTool(skills: readonly Skill[], overrides?: SkillOverrides): ToolDefinition {
  return {
    name: "SuggestSkills",
    description: "Suggests skills that fit the described task.",
    inputSchema: textSchema("task", "Description of the task to match skills against."),
    sideEffects: "read",
    async run(input) {
      const task = (typeof input["task"] === "string" ? input["task"] : "").toLowerCase();
      const terms = task.split(/[^\p{L}\p{N}]+/u).filter((term) => term.length > 2);
      const ranked = enabledSkills(skills, overrides)
        .map((skill) => ({ skill, score: scoreSkill(skill, terms) }))
        .filter((item) => item.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 5);
      return renderSummaries(ranked.map((item) => summarize(item.skill, overrides)));
    },
  };
}

function slugify(context: string): string {
  const slug = context.toLowerCase().split(/[^a-z0-9]+/).filter((part) => part !== "").slice(0, 4).join("-");
  return slug === "" ? "new-skill" : slug;
}

/**
 * Buduje narzędzie proponujące szkic nowej umiejętności na podstawie opisu
 * kontekstu. Narzędzie zwraca propozycję z nazwą, opisem i warunkami użycia, nie
 * tworząc przy tym żadnych plików.
 *
 * @returns Definicja narzędzia propozycji umiejętności.
 */
function proposeSkillsTool(): ToolDefinition {
  return {
    name: "ProposeSkills",
    description: "Proposes a new skill scaffold from the current context; does not create files.",
    inputSchema: {
      type: "object",
      properties: { context: { type: "string", description: "What the skill should help with." } },
      additionalProperties: false,
    },
    sideEffects: "read",
    async run(input) {
      const context = typeof input["context"] === "string" ? input["context"].trim() : "";
      const proposal = {
        name: slugify(context),
        description: context === "" ? "Describe when this skill should be used." : context,
        whenToUse: context === "" ? "" : `Use when the task resembles: ${context}`,
      };
      const text = `Proposed skill "${proposal.name}". Add a SKILL.md with name, description and when_to_use.`;
      return { view: viewModel(markdown(text)), text, data: { proposal } };
    },
  };
}

/**
 * Buduje komplet narzędzi modelu dla umiejętności: wykaz, wyszukiwanie, dobór
 * oraz propozycję.
 *
 * @param skills Zbiór umiejętności.
 * @param overrides Mapa trybów umiejętności albo wartość nieokreślona.
 * @returns Lista definicji narzędzi umiejętności.
 */
function catalogTools(skills: readonly Skill[], overrides?: SkillOverrides): ToolDefinition[] {
  return [
    listSkillsTool(skills, overrides),
    searchSkillsTool(skills, overrides),
    suggestSkillsTool(skills, overrides),
    proposeSkillsTool(),
  ];
}

export {
  catalogTools,
  listSkillsTool,
  searchSkillsTool,
  suggestSkillsTool,
  proposeSkillsTool,
  summarize,
  enabledSkills,
};
export type { SkillSummary };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
