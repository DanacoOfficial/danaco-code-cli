// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Umiejętność to katalog z plikiem SKILL.md, którego nagłówek YAML podaje nazwę i opis z frazami,
// po których model rozpoznaje, kiedy ją wczytać. Code CLI czyta tylko proste klucze nagłówka, bo
// pliki umiejętności Danaco nie używają zagnieżdżonych struktur poza listą `allowed-tools`.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

interface Skill {
  name: string;
  description: string;
  directory: string;
  body: string;
  allowedTools: string[];
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function unquote(value: string): string {
  const trimmed = value.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'")))
    return trimmed.length >= 2 ? trimmed.slice(1, -1) : trimmed;
  return trimmed;
}

// Blok `>` składa wiersze w jeden akapit spacjami, a blok `|` zachowuje podziały wierszy, tak jak YAML.
function parseFrontmatter(text: string): { fields: Record<string, string | string[]>; body: string } {
  const normalized = text.replace(/\r\n/g, "\n");
  const match = /^---\n([\s\S]*?)\n---\n?/.exec(normalized);
  if (match === null) return { fields: {}, body: normalized };
  const fields: Record<string, string | string[]> = {};
  const lines = (match[1] ?? "").split("\n");
  for (let index = 0; index < lines.length; index++) {
    const key = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(lines[index] ?? "");
    if (key === null) continue;
    const name = key[1] ?? "";
    const value = (key[2] ?? "").trim();
    const nested: string[] = [];
    while (index + 1 < lines.length && /^(\s+\S|\s*$)/.test(lines[index + 1] ?? "") && !/^[A-Za-z0-9_-]+:/.test(lines[index + 1] ?? "")) nested.push(lines[++index] ?? "");
    if (value === ">" || value === ">-" || value === "|" || value === "|-") {
      const content = nested.map((row) => row.trim());
      fields[name] = value.startsWith(">") ? content.filter((row) => row !== "").join(" ") : content.join("\n").trim();
    } else if (value === "" && nested.some((row) => /^\s*-\s/.test(row))) {
      fields[name] = nested.filter((row) => /^\s*-\s/.test(row)).map((row) => unquote(row.replace(/^\s*-\s/, "")));
    } else if (value.startsWith("[") && value.endsWith("]")) {
      fields[name] = value.slice(1, -1).split(",").map(unquote).filter((item) => item !== "");
    } else {
      fields[name] = unquote([value, ...nested.map((row) => row.trim())].filter((row) => row !== "").join(" "));
    }
  }
  return { fields, body: normalized.slice(match[0].length) };
}

/**
 * Wczytuje umiejętności z podanych katalogów: każdy podkatalog z plikiem SKILL.md. Przy powtórzonej
 * nazwie wygrywa katalog podany wcześniej, żeby umiejętność projektu mogła zastąpić ogólną.
 */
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
      const { fields, body } = parseFrontmatter(text);
      const name = typeof fields["name"] === "string" && fields["name"] !== "" ? fields["name"] : entry;
      if (skills.has(name)) continue;
      const description = typeof fields["description"] === "string" ? fields["description"].slice(0, descriptionLimit) : "";
      const tools = fields["allowed-tools"];
      const allowedTools = Array.isArray(tools) ? tools : typeof tools === "string" && tools !== "" ? tools.split(/[,\s]+/).filter((item) => item !== "") : [];
      skills.set(name, { name, description, directory, body, allowedTools });
    }
  }
  return [...skills.values()];
}

export { loadSkills, parseFrontmatter };
export type { Skill };
