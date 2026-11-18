// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wbudowanego handlera trybów pracy Danaco (odpowiednik `danaco-work-hook`). Odpowiada za
// egzekwowanie blokad ustawionych przez operatora (tylko odczyt, blokada powłoki i zapisu plików).
// Zachowanie odtworzone z dokumentacji i z obserwowanego kontraktu, nie z kodu usługi.

// --- Narzędzia zapisu i bramka trybów pracy ---
import { allow, deny } from "./outcome.ts";
import type { DanacoHookOutcome } from "./outcome.ts";

/** Narzędzia zmieniające pliki, objęte blokadami zapisu i trybu tylko do odczytu. */
const WRITE_TOOLS: ReadonlySet<string> = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);

/**
 * Odmawia użycia narzędzia zablokowanego przez aktywny tryb pracy: tryb tylko do odczytu blokuje
 * zapis i powłokę, blokada powłoki blokuje `Bash`, a blokada zapisu blokuje narzędzia edycji.
 */
function workModeGate(tool: string, activeLocks: ReadonlySet<string>): DanacoHookOutcome {
  if (activeLocks.has("read-only") && (WRITE_TOOLS.has(tool) || tool === "Bash"))
    return deny(`[DANACO_MODE_NOTICE] Read-only mode blocks \`${tool}\`.`, "read-only mode");
  if (activeLocks.has("bash") && tool === "Bash")
    return deny("[DANACO_MODE_NOTICE] Shell lock blocks `Bash`.", "shell lock");
  if (activeLocks.has("file-write") && WRITE_TOOLS.has(tool))
    return deny(`[DANACO_MODE_NOTICE] File-write lock blocks \`${tool}\`.`, "file-write lock");
  return allow();
}

export { WRITE_TOOLS, workModeGate };
