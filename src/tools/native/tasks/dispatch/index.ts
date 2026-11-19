// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { ToolDefinition } from "../../core/index.ts";
import { taskDispatch } from "./dispatch.ts";

const tools: readonly ToolDefinition[] = [taskDispatch];

export { tools, taskDispatch };
export { AGENTS_SERVICE, TASKS_SERVICE } from "./ports.ts";
export type { AgentRequest, AgentSnapshot, AgentState, AgentsPort, TaskCard, TaskChange, TaskPriority, TaskUpdate, TasksPort } from "./ports.ts";
