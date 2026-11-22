// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: index (sektor umiejętności Danaco Code).
// Odpowiedzialność: moduł stanowi publiczny punkt wejścia sektora umiejętności
//   i reeksportuje typy oraz funkcje odkrywania, wczytywania, diagnostyki,
//   nadawania uprawnień i udostępniania umiejętności jako narzędzi modelu.
// Zależności: moduły składowe sektora umiejętności (keys, loader, tool,
//   frontmatter, metadata, overrides, discovery, granting, doctor oraz
//   catalog-tools).
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

export * from "./keys.ts";
export * from "./loader.ts";
export * from "./tool.ts";
export { parseSkillFrontmatter, isFrontmatterBroken, unquote } from "./frontmatter.ts";
export type { SkillFrontmatter, FrontmatterValue } from "./frontmatter.ts";
export { buildSkill, firstBodyLine, asString, asBoolean, asToolList } from "./metadata.ts";
export type { BuildSkillArgs } from "./metadata.ts";
export * from "./overrides.ts";
export * from "./discovery.ts";
export * from "./granting.ts";
export {
  diagnoseEntry,
  diagnoseSkills,
  brokenSkills,
  collectSkillFiles,
  runSkillDoctor,
  skillDoctorReport,
} from "./doctor.ts";
export type { SkillFileEntry, SkillDiagnosis } from "./doctor.ts";
export {
  catalogTools,
  listSkillsTool,
  searchSkillsTool,
  suggestSkillsTool,
  proposeSkillsTool,
  summarize,
  enabledSkills,
} from "./catalog-tools.ts";
export type { SkillSummary } from "./catalog-tools.ts";

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
