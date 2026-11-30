// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: tool (sektor umiejętności Danaco Code).
// Odpowiedzialność: moduł udostępnia narzędzie wczytujące treść umiejętności do
//   rozmowy na żądanie modelu; w konfiguracji systemowej pozostaje wyłącznie
//   wykaz nazw i opisów. Tryb umiejętności oraz blokada wywołania przez model
//   rozstrzygają, czy model może ją uruchomić.
// Zależności: typ definicji narzędzia, moduł widoku oraz moduły `loader` i
//   `overrides` sektora umiejętności.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { ToolDefinition } from "../tools/tool.ts";
import { markdown, viewModel } from "../view/index.ts";
import type { Skill } from "./loader.ts";
import {
  disabledSkillMessage,
  modelInvocationBlockedMessage,
  overrideFor,
  resolveInvocation,
} from "./overrides.ts";
import type { SkillOverrides } from "./overrides.ts";

/** Token zastępowany w treści umiejętności bezwzględną ścieżką jej katalogu. */
const SKILL_DIR_TOKEN = "${DANACO_SKILL_DIR}";

/** Opcje narzędzia umiejętności. Pole `overrides` przekazuje mapę trybów umiejętności. */
interface SkillToolOptions {
  overrides?: SkillOverrides;
}

/**
 * Składa treść umiejętności przekazywaną do rozmowy. Token katalogu zostaje
 * zastąpiony ścieżką katalogu umiejętności, a token argumentów treścią
 * argumentów; w razie braku tokenu argumentów niepuste argumenty zostają
 * dopisane na końcu treści.
 *
 * @param skill Umiejętność, której treść jest składana.
 * @param args Argumenty wywołania umiejętności.
 * @returns Treść umiejętności gotowa do wczytania do rozmowy.
 */
function skillText(skill: Skill, args: string): string {
  // Zamiana przez funkcję wyklucza interpretację wzorców „$&” i „$'” w podstawianej wartości.
  const substituted = skill.body.trim().replaceAll(SKILL_DIR_TOKEN, () => skill.directory);
  const withArguments = substituted.includes("$ARGUMENTS")
    ? substituted.replaceAll("$ARGUMENTS", () => args)
    : args === ""
      ? substituted
      : substituted + "\n\nARGUMENTS: " + args;
  return `Base directory for this skill: ${skill.directory}\n\n` + withArguments;
}

/**
 * Buduje wykaz umiejętności w postaci listy nazw wraz z opisami.
 *
 * @param skills Umiejętności ujęte w wykazie.
 * @returns Wielowierszowy wykaz nazw i opisów umiejętności.
 */
function skillsListing(skills: readonly Skill[]): string {
  return skills.map((skill) => `- ${skill.name}: ${skill.description}`).join("\n");
}

const TOOL_SKILLS_NOTE = "\n\nSkills of the built-in tools are not listed here: each arrives with the tool definition on the first call of that tool.";

/**
 * Buduje definicję narzędzia umiejętności. Opis narzędzia wymienia umiejętności
 * wywoływalne przez model, pomijając umiejętności narzędzi wbudowanych, które
 * docierają wraz z definicją odpowiedniego narzędzia. Wywołanie narzędzia
 * wczytuje treść wskazanej umiejętności albo zgłasza błąd, gdy umiejętność jest
 * nieznana, wyłączona bądź niedostępna dla modelu.
 *
 * @param skills Zbiór dostępnych umiejętności.
 * @param options Opcje narzędzia, w tym mapa trybów umiejętności.
 * @returns Definicja narzędzia umiejętności.
 */
function skillTool(skills: readonly Skill[], options: SkillToolOptions = {}): ToolDefinition {
  const overrides = options.overrides;
  const byName = new Map(skills.map((skill) => [skill.name, skill]));
  const listed = skills.filter((skill) => skill.tool === undefined && resolveInvocation(skill, overrideFor(skill.name, overrides)).listed);
  const note = skills.some((skill) => skill.tool !== undefined) ? TOOL_SKILLS_NOTE : "";
  return {
    name: "Skill",
    description: "Loads a skill: its instructions enter the conversation for the task at hand.\n\nAvailable skills:\n" + skillsListing(listed) + note,
    inputSchema: {
      type: "object",
      properties: {
        skill: { type: "string", description: "Exact name of the skill from the list." },
        args: { type: "string", description: "Optional arguments passed to the skill." },
      },
      required: ["skill"],
    },
    sideEffects: "read",
    async run(input) {
      const name = typeof input["skill"] === "string" ? input["skill"].replace(/^\//, "") : "";
      const skill = byName.get(name);
      if (skill === undefined) {
        const text = `Unknown skill: ${name}. Available skills: ${listed.map((item) => item.name).join(", ")}`;
        return { view: viewModel(markdown(text)), text, isError: true };
      }
      const invocation = resolveInvocation(skill, overrideFor(name, overrides));
      if (!invocation.enabled) {
        const text = disabledSkillMessage(name);
        return { view: viewModel(markdown(text)), text, isError: true };
      }
      if (!invocation.modelInvocable) {
        const text = modelInvocationBlockedMessage(name);
        return { view: viewModel(markdown(text)), text, isError: true };
      }
      const text = skillText(skill, typeof input["args"] === "string" ? input["args"] : "");
      return { view: viewModel(markdown(text)), text, data: { skill: skill.name, allowedTools: skill.allowedTools } };
    },
  };
}

export { skillText, skillTool, skillsListing, SKILL_DIR_TOKEN };
export type { SkillToolOptions };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
