// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł narzędzia AgentStop. Odpowiada za zatrzymanie agenta w tle znacznikiem `zatrzymaj` z
// krótkim oczekiwaniem na koniec procesu i czasem łaski przed SIGTERM; zakończony agent wraca
// bez zmian.

import type { ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import { agentDescription } from "./describe.ts";
import { NUMBER_PROPERTY, agentNumber, flatSchema, requirePermission, runtimeOf } from "./common.ts";
import type { AgentsRuntime } from "./common.ts";
import { stopAgent } from "./runner.ts";
import { WORKING_STATES, processAlive } from "./store.ts";
import type { AgentRecord } from "./store.ts";
import type { AgentsSettings } from "./config.ts";
import { URIS, agentView } from "./views.ts";
import type { ResultLink } from "./views.ts";

// --- Zatrzymanie ---
/** Zatrzymuje agenta; agent w stanie końcowym z martwym procesem wraca bez zmian. */
async function stopRecord(runtime: AgentsRuntime, number: number, context: ToolContext): Promise<AgentRecord> {
  const { store, settings } = runtime;
  const record = store.load(number, context.clock.now());
  if (!WORKING_STATES.includes(record.state) && !processAlive(record.runnerPid)) return record;
  await stopAgent(store, record, settings, context.clock);
  return store.load(number, context.clock.now());
}

/** Odnośniki wyniku: stan agenta oraz wynik częściowy, gdy plik istnieje. */
function stopLinks(runtime: AgentsRuntime, number: number): ResultLink[] {
  const links: ResultLink[] = [{ uri: URIS.status(number), description: "State of agent #" + String(number), mime: "text/markdown", name: "agent-" + String(number) + "-status" }];
  if (runtime.store.hasResultFile(number)) links.push({ uri: URIS.result(number), description: "Partial result of agent #" + String(number), mime: "text/plain", name: "agent-" + String(number) + "-result" });
  return links;
}

/** Wykonanie `AgentStop`. */
async function runStop(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const runtime = runtimeOf(context);
  const { settings, store } = runtime;
  const number = agentNumber(input, settings);
  store.load(number, context.clock.now());
  await requirePermission(context, "AgentStop", "write", input, store.agentDir(number));
  const record = await stopRecord(runtime, number, context);
  const nowMs = context.clock.now();
  const text = agentDescription(record, store, settings, nowMs, { withResult: false });
  return { view: agentView(record, settings, nowMs), data: { agent: record, links: stopLinks(runtime, number) }, text };
}

// --- Definicja narzędzia ---
/** Definicja `AgentStop`. */
function agentStopTool(_settings: AgentsSettings): ToolDefinition {
  return {
    name: "AgentStop",
    title: "Stop background agent",
    description: "Stops a background agent of this session: ends the agent process and keeps the session for resumption.\n\n# Instructions\n- Use it when the agent work is unnecessary, goes beyond the task or exceeds the budget.\n- `AgentSend` resumes a stopped agent; stopping again returns the same state.\n\nDo NOT stop an agent to read its result; `AgentResult` serves that.\n\nExample: number 3.",
    inputSchema: flatSchema({ number: NUMBER_PROPERTY }, ["number"]),
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    run: runStop,
  };
}

export { agentStopTool, runStop, stopLinks, stopRecord };
