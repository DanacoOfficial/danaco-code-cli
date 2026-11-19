// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wczytuje umiejętności z katalogów; przy powtórzonej nazwie wygrywa katalog podany wcześniej.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { parseSkillFrontmatter } from "./frontmatter.ts";
import type { FrontmatterValue } from "./frontmatter.ts";
import { buildSkill } from "./metadata.ts";
import type { Skill } from "./metadata.ts";

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Katalog z własnym `SKILL.md` jest jedną umiejętnością (katalogi z pluginów); inny jest korzeniem umiejętności. */
function skillEntries(root: string): { root: string; entries: string[] } {
  if (isFile(join(root, "SKILL.md"))) return { root: dirname(root), entries: [basename(root)] };
  try {
    return { root, entries: readdirSync(root).sort() };
  } catch {
    return { root, entries: [] };
  }
}

function loadSkills(directories: readonly string[], descriptionLimit = 1024): Skill[] {
  const skills = new Map<string, Skill>();
  for (const listed of directories) {
    if (!isDirectory(listed)) continue;
    const { root, entries } = skillEntries(listed);
    for (const entry of entries) {
      const directory = join(root, entry);
      let text: string;
      try {
        text = readFileSync(join(directory, "SKILL.md"), "utf8");
      } catch {
        continue;
      }
      const skill = buildSkill({ entry, directory, parsed: parseSkillFrontmatter(text), descriptionLimit });
      if (skills.has(skill.name)) continue;
      skills.set(skill.name, skill);
    }
  }
  return [...skills.values()];
}

function parseFrontmatter(text: string): { fields: Record<string, FrontmatterValue>; body: string } {
  const parsed = parseSkillFrontmatter(text);
  return { fields: parsed.fields, body: parsed.body };
}

export { loadSkills, parseFrontmatter };
export type { Skill };
