// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Narzędzie Skill wczytuje treść umiejętności do rozmowy na żądanie modelu; w prompcie jest tylko wykaz
// nazw i opisów. Tryb skillOverrides oraz disable-model-invocation decydują, czy model może ją uruchomić.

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

const SKILL_DIR_TOKEN = "${DANACO_SKILL_DIR}";

interface SkillToolOptions {
  overrides?: SkillOverrides;
}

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

function skillsListing(skills: readonly Skill[]): string {
  return skills.map((skill) => `- ${skill.name}: ${skill.description}`).join("\n");
}

const TOOL_SKILLS_NOTE = "\n\nSkills of the built-in tools are not listed here: each arrives with the tool definition on the first call of that tool.";

/** Buduje narzędzie Skill; opis wymienia umiejętności wywoływalne przez model, bez skilli narzędzi wbudowanych. */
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
