// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Reeksport modułów sektora umiejętności.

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
