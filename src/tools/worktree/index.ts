// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { ToolDefinition, ToolRegistry } from "../tool.ts";
import { WORKTREE_TOOLS, createEnterWorktreeTool, createExitWorktreeTool } from "./worktree-tools.ts";
import type { WorktreeToolsDeps } from "./worktree-tools.ts";

function worktreeTools(deps: WorktreeToolsDeps = {}): ToolDefinition[] {
  return [createEnterWorktreeTool(deps), createExitWorktreeTool(deps)];
}

function registerWorktree(registry: ToolRegistry, deps: WorktreeToolsDeps = {}): void {
  for (const tool of worktreeTools(deps)) {
    const outcome = registry.register(tool);
    if (!outcome.ok) throw outcome.error;
  }
}

export { WORKTREE_TOOLS, worktreeTools, registerWorktree };
export { ENTER_WORKTREE, EXIT_WORKTREE, createEnterWorktreeTool, createExitWorktreeTool } from "./worktree-tools.ts";
export type { ExitAction, EnterRequest, ExitRequest, WorktreeResult, WorktreeController, WorktreeToolsDeps } from "./worktree-tools.ts";
