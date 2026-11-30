// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: loader (sektor umiejętności Danaco Code).
// Odpowiedzialność: moduł wczytuje umiejętności z katalogów podanych w
//   kolejności pierwszeństwa; przy powtórzonej nazwie zachowuje umiejętność z
//   katalogu wskazanego wcześniej i udostępnia pomocniczy rozkład nagłówka.
// Zależności: moduł systemu plików i ścieżek środowiska wykonawczego oraz
//   moduły `frontmatter` i `metadata` sektora umiejętności.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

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

/**
 * Wczytuje umiejętności ze wskazanych katalogów w kolejności pierwszeństwa.
 * Dla każdego katalogu odczytuje pliki `SKILL.md`, buduje z nich obiekty
 * umiejętności i pomija pozycje, których nazwa wystąpiła już wcześniej, dzięki
 * czemu katalog podany wcześniej ma pierwszeństwo przy kolizji nazw.
 *
 * @param directories Lista katalogów umiejętności w kolejności pierwszeństwa.
 * @param descriptionLimit Maksymalna długość opisu wczytywanego z nagłówka.
 * @returns Lista zbudowanych umiejętności bez powtórzeń nazw.
 */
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

/**
 * Rozkłada tekst pliku `SKILL.md` na pola nagłówka oraz treść właściwą.
 *
 * @param text Pełna treść pliku umiejętności.
 * @returns Obiekt zawierający pola nagłówka oraz treść następującą po nagłówku.
 */
function parseFrontmatter(text: string): { fields: Record<string, FrontmatterValue>; body: string } {
  const parsed = parseSkillFrontmatter(text);
  return { fields: parsed.fields, body: parsed.body };
}

export { loadSkills, parseFrontmatter };
export type { Skill };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
