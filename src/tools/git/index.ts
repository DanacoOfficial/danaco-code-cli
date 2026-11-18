// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł zbiorczy podsystemu git. Odpowiada za tablicę definicji narzędzi GitStatus, GitDiff,
// GitLog, GitShow, GitBranch i GitCommit, rejestrację w rejestrze oraz instrukcje podsystemu.

import type { ToolDefinition, ToolRegistry } from "../tool.ts";
import { FOOTER } from "./policy.ts";
import { GIT_DIFF, GIT_LOG, GIT_SHOW, GIT_STATUS } from "./read-tools.ts";
import { GIT_BRANCH, GIT_COMMIT } from "./write-tools.ts";

// --- Tablica narzędzi i rejestracja ---
/** Narzędzia podsystemu git w kolejności pierwowzoru. */
const GIT_TOOLS: ToolDefinition[] = [GIT_STATUS, GIT_DIFF, GIT_LOG, GIT_SHOW, GIT_BRANCH, GIT_COMMIT];

/** Rejestruje wszystkie narzędzia git; powtórzona rejestracja jest zgłaszana przez rejestr. */
function registerGit(registry: ToolRegistry): void {
  for (const tool of GIT_TOOLS) registry.register(tool);
}

/** Instrukcje podsystemu dla modelu: wykaz narzędzi, zakres polityki i stopka autorstwa. */
function gitInstructions(): string {
  return "Repozytorium git w Danaco: GitStatus (stan), GitDiff (zmiany), GitLog (historia), GitShow (rewizja), GitBranch (gałęzie) "
    + "i GitCommit (rewizja pod polityką: bez gałęzi chronionych, bez poświadczeń, bez push i force). Stopka autorstwa: " + FOOTER;
}

export { GIT_TOOLS, registerGit, gitInstructions };
export * from "./settings.ts";
export * from "./guard.ts";
export * from "./repo.ts";
export * from "./status.ts";
export * from "./history.ts";
export * from "./policy.ts";
export * from "./writes.ts";
export * from "./output.ts";
export * from "./arguments.ts";
export * from "./common.ts";
export * from "./descriptions.ts";
export * from "./read-tools.ts";
export * from "./write-tools.ts";
