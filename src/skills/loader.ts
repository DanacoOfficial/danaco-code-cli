// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wczytuje umiejętności z katalogów; przy powtórzonej nazwie wygrywa katalog podany wcześniej.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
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

function loadSkills(directories: readonly string[], descriptionLimit = 1024): Skill[] {
  const skills = new Map<string, Skill>();
  for (const root of directories) {
    if (!isDirectory(root)) continue;
    let entries: string[];
    try {
      entries = readdirSync(root).sort();
    } catch {
      continue;
    }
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
