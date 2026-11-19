// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Diagnostyka umiejętności: wykrywa pliki SKILL.md z zepsutym nagłówkiem, który wczytuje się z pominięciem
// wszystkich pól (nazwa spada do katalogu, opis do pierwszego wiersza treści, allowed-tools przestaje działać).

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { isFrontmatterBroken, parseSkillFrontmatter } from "./frontmatter.ts";
import { asString } from "./metadata.ts";

interface SkillFileEntry {
  directory: string;
  name: string;
  text: string;
}

interface SkillDiagnosis {
  name: string;
  directory: string;
  status: "ok" | "broken";
  problems: string[];
}

function diagnoseEntry(entry: SkillFileEntry): SkillDiagnosis {
  const parsed = parseSkillFrontmatter(entry.text);
  const broken = isFrontmatterBroken(parsed);
  const named = broken ? undefined : asString(parsed.fields["name"]);
  return { name: named ?? entry.name, directory: entry.directory, status: broken ? "broken" : "ok", problems: parsed.problems };
}

function diagnoseSkills(entries: readonly SkillFileEntry[]): SkillDiagnosis[] {
  return entries.map(diagnoseEntry);
}

function brokenSkills(entries: readonly SkillFileEntry[]): SkillDiagnosis[] {
  return diagnoseSkills(entries).filter((item) => item.status === "broken");
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Zbiera pliki SKILL.md z katalogów; brakujące pliki i katalogi pomija bez błędu. */
function collectSkillFiles(directories: readonly string[]): SkillFileEntry[] {
  const entries: SkillFileEntry[] = [];
  for (const root of directories) {
    if (!isDirectory(root)) continue;
    for (const name of readdirSync(root).sort()) {
      const directory = join(root, name);
      try {
        entries.push({ directory, name, text: readFileSync(join(directory, "SKILL.md"), "utf8") });
      } catch {
        continue;
      }
    }
  }
  return entries;
}

function runSkillDoctor(directories: readonly string[]): SkillDiagnosis[] {
  return diagnoseSkills(collectSkillFiles(directories));
}

/** Zwięzły raport diagnostyczny: liczba zepsutych plików i ich ścieżki albo potwierdzenie poprawności. */
function skillDoctorReport(diagnoses: readonly SkillDiagnosis[]): string {
  const broken = diagnoses.filter((item) => item.status === "broken");
  if (broken.length === 0) return `Checked ${diagnoses.length} skill(s); frontmatter is valid.`;
  const lines = broken.map((item) => `- ${item.directory}: ${item.problems.join("; ") || "frontmatter failed to parse"}`);
  return `Broken frontmatter in ${broken.length} skill(s):\n` + lines.join("\n");
}

export {
  diagnoseEntry,
  diagnoseSkills,
  brokenSkills,
  collectSkillFiles,
  runSkillDoctor,
  skillDoctorReport,
};
export type { SkillFileEntry, SkillDiagnosis };
