// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Handler trybów pracy Danaco (odpowiednik `danaco-work-hook`): egzekwuje blokady operatora.

import { allow, deny } from "./outcome.ts";
import type { DanacoHookOutcome } from "./outcome.ts";

const WRITE_TOOLS: ReadonlySet<string> = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);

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
