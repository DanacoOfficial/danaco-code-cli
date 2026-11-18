// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wbudowanego handlera programów Danaco (odpowiednik `danaco-programs-hook`). Odpowiada za
// wymóg odczytu opisu programu przed jego użyciem. Zachowanie odtworzone z dokumentacji i
// z obserwowanego kontraktu, nie z kodu usługi.

// --- Wejście i rozstrzygnięcie wymogu opisu programu ---
import { allow, deny } from "./outcome.ts";
import type { DanacoHookOutcome } from "./outcome.ts";

/** Wejście: narzędzie, program, zbiór opisanych programów i znacznik opcjonalnego skilla. */
interface ProgramsGuardInput {
  toolName: string;
  program?: string;
  describedPrograms: ReadonlySet<string>;
  optionalSkill: boolean;
}

/**
 * Odmawia użycia programu, którego opis nie został odczytany w tej sesji. Programy bez wskazanego
 * programu i programy z opcjonalnym skillem przechodzą; opisane wcześniej programy przechodzą.
 */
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
