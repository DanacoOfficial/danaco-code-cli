// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Handler programów Danaco (odpowiednik `danaco-programs-hook`): wymaga odczytu opisu programu.

import { allow, deny } from "./outcome.ts";
import type { DanacoHookOutcome } from "./outcome.ts";

interface ProgramsGuardInput {
  toolName: string;
  program?: string;
  describedPrograms: ReadonlySet<string>;
  optionalSkill: boolean;
}

function programsGuard(input: ProgramsGuardInput): DanacoHookOutcome {
  if (input.program === undefined) return allow();
  if (input.optionalSkill) return allow();
  if (input.describedPrograms.has(input.program)) return allow();
  const notice =
    `[DANACO_RESOURCES_NOTICE] Run of \`${input.program}\` rejected. ` +
    "Skill not read in this session. Skill read required: `danaco_programs_describe` with `include_skill=true`.";
  return deny(notice, "program description not read");
}

export { programsGuard };
export type { ProgramsGuardInput };
