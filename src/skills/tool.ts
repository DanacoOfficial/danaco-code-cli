// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Narzędzie Skill wczytuje treść umiejętności do rozmowy dopiero wtedy, gdy model jej potrzebuje;
// w prompcie systemowym jest tylko wykaz nazw i opisów, żeby nie zajmować kontekstu treścią
// wszystkich umiejętności naraz.

import type { ToolDefinition } from "../tools/tool.ts";
import { markdown, viewModel } from "../view/index.ts";
import type { Skill } from "./loader.ts";

// Zapis nagłówka katalogu jest taki sam jak w pierwowzorze, bo treść umiejętności odwołuje się do
// plików względem tego katalogu.
function skillText(skill: Skill, args: string): string {
  const body = skill.body.trim();
  const withArguments = body.includes("$ARGUMENTS") ? body.replaceAll("$ARGUMENTS", args) : args === "" ? body : body + "\n\nARGUMENTS: " + args;
  return `Base directory for this skill: ${skill.directory}\n\n` + withArguments;
}

function skillsListing(skills: readonly Skill[]): string {
  return skills.map((skill) => `- ${skill.name}: ${skill.description}`).join("\n");
}

function skillTool(skills: readonly Skill[]): ToolDefinition {
  const byName = new Map(skills.map((skill) => [skill.name, skill]));
  return {
    name: "Skill",
    description: "Loads a skill: its instructions enter the conversation for the task at hand.\n\nAvailable skills:\n" + skillsListing(skills),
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
        const text = `Unknown skill: ${name}. Available skills: ${[...byName.keys()].join(", ")}`;
        return { view: viewModel(markdown(text)), text, isError: true };
      }
      const text = skillText(skill, typeof input["args"] === "string" ? input["args"] : "");
      return { view: viewModel(markdown(text)), text, data: { skill: skill.name, allowedTools: skill.allowedTools } };
    },
  };
}

export { skillText, skillTool, skillsListing };
