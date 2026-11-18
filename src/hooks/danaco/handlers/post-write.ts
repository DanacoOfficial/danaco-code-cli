// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wbudowanego handlera zapisu Danaco (odpowiednik `danaco-post-write-hook`). Odpowiada za
// tryb naprawy nazewnictwa: dopóki plik nie jest poprawiony, wolno użyć tylko narzędzi odczytu
// i zapisu do wskazanego pliku. Zachowanie odtworzone z dokumentacji, nie z kodu usługi.

// --- Narzędzia odczytu i edycji oraz bramka trybu naprawy ---
import { allow, deny } from "./outcome.ts";
import type { DanacoHookOutcome } from "./outcome.ts";

/** Narzędzia odczytu dozwolone w trybie naprawy nazewnictwa. */
const READ_TOOLS: ReadonlySet<string> = new Set(["Read", "Glob", "Grep", "LSP", "SearchFile", "SearchContent", "Stat"]);

/** Narzędzia edycji objęte ograniczeniem trybu naprawy do wskazanego pliku. */
const EDIT_TOOLS: ReadonlySet<string> = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);

/** Wejście bramki: narzędzie, cel naprawy oraz ścieżka, której dotyczy narzędzie. */
interface RepairModeInput {
  tool: string;
  repairTarget?: string;
  targetPath?: string;
}

/**
 * Poza trybem naprawy przepuszcza wszystko; w trybie naprawy wolno odczyt, a edycję
 * tylko do wskazanego pliku; pozostałe narzędzia odmawia.
 */
function postWriteGate(input: RepairModeInput): DanacoHookOutcome {
  if (input.repairTarget === undefined) return allow();
  if (READ_TOOLS.has(input.tool)) return allow();
  if (EDIT_TOOLS.has(input.tool)) {
    if (input.targetPath === input.repairTarget) return allow();
    return deny(`[DANACO_RESOURCES_NOTICE] Naming-repair mode: only ${input.repairTarget} may be written.`, "repair write scope");
  }
  return deny(`[DANACO_RESOURCES_NOTICE] Naming-repair mode: only read tools and writing ${input.repairTarget} are allowed.`, "repair tool scope");
}

export { READ_TOOLS, EDIT_TOOLS, postWriteGate };
export type { RepairModeInput };
