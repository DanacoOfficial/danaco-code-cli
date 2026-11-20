// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { ToolError } from "../core/index.ts";
import type { JsonSchemaProperty, SideEffects, ToolContext, ToolResult } from "../core/index.ts";
import { agentReport, checkResultSchema } from "./report.ts";
import { readHandback } from "./review/handback.ts";
import { readAgentsSettings } from "./settings.ts";
import type { AgentsSettings } from "./settings.ts";
import { AgentStore } from "./store.ts";
import type { AgentRecord } from "./store.ts";
import type { AgentsRuntime } from "./turn.ts";

/** Interfejs programu tasks używany do przypisania zadań agentowi; podłącza go integrator pod nazwą `tasks`. */
interface TasksService {
  update(change: { taskId: string; owner?: string; status?: string }): Promise<unknown> | unknown;
}

/** Interfejs programu git używany do punktu kontrolnego; podłącza go integrator pod nazwą `git`. */
interface GitService {
  checkpoint(request: { directory: string; label: string }): Promise<{ id: string }> | { id: string };
}

/** Pula równoległości rdzenia dla zadań prowadzących tury agentów; nie zajmuje limitu wspólnego pozostałych narzędzi. */
const AGENT_POOL = "agent";

const NUMBER_PROPERTY: JsonSchemaProperty = { type: "integer", minimum: 1, description: "Numer agenta w tej sesji z wyniku uruchomienia albo wykazu. Domyślnie brak (wymagany, gdy pominięto pozostałe wskazania agenta)." };
const WORK_ID_PROPERTY: JsonSchemaProperty = {
  type: "string",
  pattern: "^work-[0-9]+$",
  description: "Identyfikator zadania w tle z potwierdzenia AgentStart albo AgentSend; wskazuje agenta, gdy jego numer nie jest jeszcze znany. Domyślnie brak.",
};
const NUMBERS_PROPERTY: JsonSchemaProperty = { type: "array", items: { type: "integer", minimum: 1 }, minItems: 1, maxItems: 50, description: "Numery wielu agentów obsługiwanych jednym wywołaniem. Domyślnie brak." };

/** Zależności wywołania; ustawienia Operatora są czytane dopiero przy pierwszym użyciu. */
function runtimeOf(context: ToolContext): AgentsRuntime {
  let settings: AgentsSettings | undefined;
  return {
    context,
    store: new AgentStore(context.session),
    get settings(): AgentsSettings {
      settings ??= readAgentsSettings(context.env);
      return settings;
    },
  };
}

/** Usługa innego programu albo `null`, gdy integrator jej nie podłączył. */
function optionalService<T>(context: ToolContext, name: string): T | null {
  try {
    return context.service<T>(name);
  } catch {
    return null;
  }
}

async function requirePermission(context: ToolContext, sideEffects: SideEffects, input: Record<string, unknown>, target: string): Promise<void> {
  const decision = await context.permission({ tool: context.call.tool, sideEffects, input, target });
  if (decision.behavior !== "allow") throw new ToolError("permission_denied", "Brak zgody na wywołanie " + context.call.tool + (decision.reason === undefined ? "." : ": " + decision.reason + "."));
}

function recordByWork(runtime: AgentsRuntime, workId: string): AgentRecord {
  const record = runtime.store.byWork(workId);
  if (record === null) throw new ToolError("not_found", "Zadanie " + workId + " nie prowadzi agenta tej sesji.", "Numery agentów podaje AgentList.");
  return record;
}

/** Podpowiedź braku wskazania agenta: wymienia wyłącznie parametry przyjmowane przez wywołane narzędzie. */
const INDICATION_HINTS: Readonly<Record<string, string>> = {
  AgentStop: "Podaj number, numbers, work_id albo all.",
  AgentSend: "Podaj number, numbers albo work_id.",
};
const SINGLE_INDICATION_HINT = "Podaj number albo work_id.";

/** Agenci wskazani przez `number`, `numbers`, `work_id` albo `all`; wskazania podane razem sumują się, brak wskazania jest błędem. */
function resolveAgents(runtime: AgentsRuntime, input: Record<string, unknown>): AgentRecord[] {
  const numbers = new Set<number>();
  if (typeof input["number"] === "number") numbers.add(input["number"]);
  if (Array.isArray(input["numbers"])) for (const item of input["numbers"]) numbers.add(Number(item));
  if (typeof input["work_id"] === "string") numbers.add(recordByWork(runtime, input["work_id"]).number);
  if (input["all"] === true) for (const record of runtime.store.all()) if (record.state === "working") numbers.add(record.number);
  if (numbers.size === 0 && input["all"] !== true) throw new ToolError("invalid_argument", "Brak wskazania agenta.", INDICATION_HINTS[runtime.context.call.tool] ?? SINGLE_INDICATION_HINT);
  return [...numbers].sort((left, right) => left - right).map((number) => runtime.store.load(number));
}

function resolveAgent(runtime: AgentsRuntime, input: Record<string, unknown>): AgentRecord {
  const records = resolveAgents(runtime, input);
  const first = records[0];
  if (first === undefined || records.length !== 1) throw new ToolError("invalid_argument", "Wskazania number i work_id dotyczą różnych agentów.", "Podaj jedno wskazanie.");
  return first;
}

/** Dane agenta dla Code CLI i innych programów. */
interface AgentView {
  number: number;
  state: string;
  type: string;
  model: string;
  description: string;
  directory: string;
  branch: string;
  writeScope: string[];
  costUsd: number;
  turns: number;
  startedAt: number;
  endedAt: number | null;
  resultPath: string;
  error: string;
}

function agentView(record: AgentRecord): AgentView {
  return {
    number: record.number,
    state: record.state,
    type: record.type,
    model: record.model,
    description: record.description,
    directory: record.directory,
    branch: record.branch,
    writeScope: record.writeScope,
    costUsd: record.costUsd,
    turns: record.turns,
    startedAt: record.startedAt,
    endedAt: record.endedAt,
    resultPath: record.resultPath,
    error: record.error,
  };
}

/** Wynik zakończonej tury: zwięzły raport, kontrola `result_schema` i dane strukturalne. */
function turnResult(runtime: AgentsRuntime, record: AgentRecord, note = "", summaryChars = runtime.settings.summaryChars): ToolResult {
  const resultText = runtime.store.readResult(record.number);
  let text = agentReport(record, resultText, runtime.context.clock.now(), { summaryChars, note });
  const data: { agent: AgentView; structured?: unknown } = { agent: agentView(record) };
  let isError = record.state === "failed";
  if (record.resultSchema !== null && record.state === "finished") {
    const verdict = checkResultSchema(record.resultSchema, resultText);
    const returned = readHandback(runtime.context, record.number)?.accepted ?? null;
    if (returned !== null) data.structured = returned.result;
    else if (verdict.problem === "") data.structured = verdict.value;
    else {
      isError = true;
      text += "\nwynik niezgodny z result_schema: " + verdict.problem;
    }
  }
  return isError ? { text, data, isError } : { text, data };
}

export { AGENT_POOL, NUMBERS_PROPERTY, NUMBER_PROPERTY, WORK_ID_PROPERTY, agentView, optionalService, requirePermission, resolveAgent, resolveAgents, runtimeOf, turnResult };
export type { AgentView, GitService, TasksService };
