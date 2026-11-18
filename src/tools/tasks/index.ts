// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Punkt zbiorczy podsystemu zadań. Odpowiada za tablicę definicji TaskCreate, TaskGet,
// TaskList, TaskUpdate oraz rejestrację w rejestrze narzędzi wbudowanych.

import type { ToolDefinition, ToolRegistry } from "../tool.ts";
import { TASK_CREATE } from "./create.ts";
import { TASK_GET } from "./get.ts";
import { TASK_LIST } from "./list.ts";
import { TASK_UPDATE } from "./update.ts";

// --- Definicje i rejestracja ---
/** Narzędzia podsystemu zadań w kolejności pierwowzoru. */
const TASKS_TOOLS: ToolDefinition[] = [TASK_CREATE, TASK_GET, TASK_LIST, TASK_UPDATE];

/** Rejestruje narzędzia zadań; powtórzona nazwa jest błędem rejestru i jest zgłaszana wyjątkiem. */
function registerTasks(registry: ToolRegistry): void {
  for (const tool of TASKS_TOOLS) {
    const result = registry.register(tool);
    if (!result.ok) throw result.error;
  }
}

export { TASKS_TOOLS, registerTasks };
export { TASKS_SETTINGS, readTasksSettings } from "./settings.ts";
export type { TasksSettings } from "./settings.ts";
export { TaskStore } from "./store.ts";
export type { StoreOptions, CreateOutcome, UpdateOutcome } from "./store.ts";
export { NativeMirror, atomicWrite } from "./mirror.ts";
export { CursorStore } from "./cursors.ts";
export { writeBoard, BOARD_FILE } from "./board.ts";
