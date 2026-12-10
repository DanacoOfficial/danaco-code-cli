// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/workspace/index.ts
// Responsibility:   Składanie narzędzi obszaru roboczego: TaskStop, EnterWorktree, ExitWorktree oraz narzędzia pamięci; adapter pamięci automatycznej sesji.
// Dependencies:     moduły tasks, worktree, memory, ports, tool, memory/auto-memory.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { AutoMemory } from "../../memory/auto-memory.ts";
import type { ToolDefinition } from "../tool.ts";
import { createMemoryForgetTool, createMemoryListTool, createMemoryReadTool, createMemoryWriteTool } from "./memory.ts";
import type { MemoryPort, WorkspacePorts } from "./ports.ts";
import { createTaskStopTool } from "./tasks.ts";
import { createEnterWorktreeTool, createExitWorktreeTool } from "./worktree.ts";

/** Narzędzia sterowania pracą i drzewem roboczym. */
function workspaceTools(ports: WorkspacePorts = {}): ToolDefinition[] {
  return [createTaskStopTool(ports), createEnterWorktreeTool(ports), createExitWorktreeTool(ports)];
}

/** Narzędzia pamięci; wymagają portu pamięci. */
function memoryTools(ports: WorkspacePorts = {}): ToolDefinition[] {
  return [createMemoryListTool(ports), createMemoryReadTool(ports), createMemoryWriteTool(ports), createMemoryForgetTool(ports)];
}

/** Port pamięci zbudowany na pamięci automatycznej sesji. */
function autoMemoryPort(memory: Pick<AutoMemory, "mode" | "view" | "run" | "directory" | "userDirectory">): MemoryPort {
  return {
    mode: () => memory.mode(),
    entries: () => memory.view().entries.map((entry) => ({ id: entry.id, scope: entry.scope, kind: entry.kind, text: entry.text, pinned: entry.pinned })),
    add: (scope, text, type) => memory.run({ kind: "add", scope, text, ...(type === undefined ? {} : { type }) }),
    forget: (id) => memory.run({ kind: "forget", id }),
    directories: () => ({ project: memory.directory, user: memory.userDirectory }),
  };
}

export { autoMemoryPort, memoryTools, workspaceTools };
export { readWorktree, WORKTREES_DIRECTORY } from "./worktree.ts";
export type { WorktreeState } from "./worktree.ts";
export type { MemoryItem, MemoryPort, TaskInfo, TaskStopOutcome, WorkspacePorts } from "./ports.ts";

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
