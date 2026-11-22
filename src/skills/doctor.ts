// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: doctor (sektor umiejętności Danaco Code).
// Odpowiedzialność: moduł diagnozuje pliki SKILL.md i wykrywa nagłówki
//   uszkodzone, które wczytują się z pominięciem wszystkich pól — nazwa zostaje
//   przejęta z katalogu, opis z pierwszego wiersza treści, a lista dozwolonych
//   narzędzi przestaje obowiązywać.
// Zależności: moduł systemu plików i ścieżek środowiska wykonawczego oraz
//   moduły `frontmatter` i `metadata` sektora umiejętności.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { isFrontmatterBroken, parseSkillFrontmatter } from "./frontmatter.ts";
import { asString } from "./metadata.ts";

/**
 * Wczytany plik umiejętności poddawany diagnozie. Pole `directory` zawiera
 * ścieżkę katalogu umiejętności, `name` nazwę katalogu, a `text` treść pliku
 * SKILL.md.
 */
interface SkillFileEntry {
  directory: string;
  name: string;
  text: string;
}

/**
 * Wynik diagnozy pojedynczej umiejętności. Pole `name` zawiera nazwę
 * umiejętności, `directory` ścieżkę katalogu, `status` ocenę poprawności
 * nagłówka, a `problems` listę wierszy niemożliwych do zinterpretowania.
 */
interface SkillDiagnosis {
  name: string;
  directory: string;
  status: "ok" | "broken";
  problems: string[];
}

/**
 * Diagnozuje pojedynczy plik umiejętności. Nazwę ustala z pola nagłówka, a przy
 * nagłówku uszkodzonym z nazwy katalogu; status odzwierciedla poprawność
 * nagłówka.
 *
 * @param entry Wczytany plik umiejętności.
 * @returns Wynik diagnozy umiejętności.
 */
function diagnoseEntry(entry: SkillFileEntry): SkillDiagnosis {
  const parsed = parseSkillFrontmatter(entry.text);
  const broken = isFrontmatterBroken(parsed);
  const named = broken ? undefined : asString(parsed.fields["name"]);
  return { name: named ?? entry.name, directory: entry.directory, status: broken ? "broken" : "ok", problems: parsed.problems };
}

/**
 * Diagnozuje zbiór plików umiejętności.
 *
 * @param entries Wczytane pliki umiejętności.
 * @returns Lista wyników diagnozy w kolejności wejściowej.
 */
function diagnoseSkills(entries: readonly SkillFileEntry[]): SkillDiagnosis[] {
  return entries.map(diagnoseEntry);
}

/**
 * Wybiera z diagnozy umiejętności wyłącznie te o nagłówku uszkodzonym.
 *
 * @param entries Wczytane pliki umiejętności.
 * @returns Lista wyników diagnozy dla umiejętności o nagłówku uszkodzonym.
 */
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

/**
 * Zbiera pliki SKILL.md z podanych katalogów. Brakujące pliki oraz katalogi
 * niebędące katalogami zostają pominięte bez zgłoszenia błędu.
 *
 * @param directories Lista katalogów przeszukiwanych pod kątem umiejętności.
 * @returns Lista wczytanych plików umiejętności.
 */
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

/**
 * Przeprowadza diagnozę umiejętności z podanych katalogów: zbiera pliki
 * SKILL.md i diagnozuje każdy z nich.
 *
 * @param directories Lista katalogów przeszukiwanych pod kątem umiejętności.
 * @returns Lista wyników diagnozy zebranych umiejętności.
 */
function runSkillDoctor(directories: readonly string[]): SkillDiagnosis[] {
  return diagnoseSkills(collectSkillFiles(directories));
}

/**
 * Buduje zwięzły raport diagnostyczny. Przy braku nagłówków uszkodzonych raport
 * potwierdza poprawność; w przeciwnym razie wymienia liczbę plików uszkodzonych
 * wraz z ich ścieżkami i opisami problemów.
 *
 * @param diagnoses Lista wyników diagnozy umiejętności.
 * @returns Tekstowy raport diagnostyczny.
 */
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
