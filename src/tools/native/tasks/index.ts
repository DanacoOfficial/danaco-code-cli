// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: punkt wejścia programu zadań sesji.
// Odpowiedzialność: moduł gromadzi definicje narzędzi TaskCreate, TaskGet, TaskList i TaskUpdate oraz
// udostępnia je razem z usługą zadań dla innych programów i z typami modelu zadań jako publiczny
// interfejs programu.
// Zależności: moduł korzysta z typu ToolDefinition warstwy narzędzi natywnych oraz z modułów create,
// get, list, update i api.

import type { ToolDefinition } from "../core/index.ts";
import { taskCreate } from "./create.ts";
import { taskGet } from "./get.ts";
import { taskList } from "./list.ts";
import { taskUpdate } from "./update.ts";

/** Niezmienna tablica definicji narzędzi programu zadań: TaskCreate, TaskGet, TaskList i TaskUpdate. */
const tools: readonly ToolDefinition[] = [taskCreate, taskGet, taskList, taskUpdate];

export { tools, taskCreate, taskGet, taskList, taskUpdate };
export { createTasksService } from "./api.ts";
export type { TaskPatch, TasksService } from "./api.ts";
export type { EvidenceItem, VerifyService, AgentInfo, AgentsService } from "./runtime.ts";
export type { Status, Priority, DoneWhen, Budget, TaskRecord } from "./model.ts";

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
