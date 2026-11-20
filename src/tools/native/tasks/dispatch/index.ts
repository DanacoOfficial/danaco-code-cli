// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: punkt wejścia programu przekazywania zadań.
// Odpowiedzialność: moduł udostępnia definicję narzędzia TaskDispatch oraz nazwy usług i typy portów
// agentów i zadań jako publiczny interfejs programu przekazywania zadań agentom.
// Zależności: moduł korzysta z typu ToolDefinition warstwy narzędzi natywnych oraz z modułów dispatch
// i ports.

import type { ToolDefinition } from "../../core/index.ts";
import { taskDispatch } from "./dispatch.ts";

/** Niezmienna tablica definicji narzędzi podprogramu przekazywania zadań: TaskDispatch. */
const tools: readonly ToolDefinition[] = [taskDispatch];

export { tools, taskDispatch };
export { AGENTS_SERVICE, TASKS_SERVICE } from "./ports.ts";
export type { AgentRequest, AgentSnapshot, AgentState, AgentsPort, TaskCard, TaskChange, TaskPriority, TaskUpdate, TasksPort } from "./ports.ts";

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
