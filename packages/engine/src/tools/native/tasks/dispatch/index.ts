// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/tasks/dispatch/index.ts
// Responsibility:   moduł udostępnia definicję narzędzia TaskDispatch oraz nazwy usług i typy portów agentów i zadań jako publiczny interfejs programu przekazywania zadań agentom.
// Dependencies:     moduł korzysta z typu ToolDefinition warstwy narzędzi natywnych oraz z modułów dispatch i ports.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { ToolDefinition } from "../../core/index.ts";
import { taskDispatch } from "./dispatch.ts";

/** Niezmienna tablica definicji narzędzi podprogramu przekazywania zadań: TaskDispatch. */
const tools: readonly ToolDefinition[] = [taskDispatch];

export { tools, taskDispatch };
export { AGENTS_SERVICE, TASKS_SERVICE } from "./ports.ts";
export type { AgentRequest, AgentSnapshot, AgentState, AgentsPort, TaskCard, TaskChange, TaskPriority, TaskUpdate, TasksPort } from "./ports.ts";

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
