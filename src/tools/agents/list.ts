// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł narzędzia AgentList. Odpowiada za wykaz agentów sesji z filtrem stanu, oczekiwanie do 3 s
// na zmianę stanu dowolnego agenta (postęp przez `emit`) oraz odnośniki do wykazu i stanów agentów.

import { sleep } from "../../shared/index.ts";
import type { ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import { LIST_FILTERS, listRender, selectAgents } from "./describe.ts";
import { choiceArgument, flatSchema, numberArgument, runtimeOf } from "./common.ts";
import type { AgentsRuntime } from "./common.ts";
import { WORKING_STATES } from "./store.ts";
import type { AgentRecord } from "./store.ts";
import type { AgentsSettings } from "./config.ts";
import { URIS, listView, waitProgress } from "./views.ts";
import type { ResultLink } from "./views.ts";

// --- Oczekiwanie na zmianę stanu ---
/** Migawka `(numer, stan)` agentów sesji do wykrycia zmiany. */
function snapshot(records: AgentRecord[]): string {
  return records.map((record) => String(record.number) + ":" + record.state).join(",");
}

/** Opis postępu: liczba pracujących agentów i czas od początku czekania `G:MM:SS`. */
function waitMessage(records: AgentRecord[], elapsedS: number): string {
  const working = records.filter((record) => WORKING_STATES.includes(record.state)).length;
  const seconds = Math.max(Math.floor(elapsedS), 0);
  const pad = (value: number): string => String(value).padStart(2, "0");
  return "waiting for a state change · " + String(working) + " working · " + String(Math.floor(seconds / 3600)) + ":" + pad(Math.floor((seconds % 3600) / 60)) + ":" + pad(seconds % 60);
}

/**
 * Czeka do `waitS` s na zmianę migawki; bez agentów albo przy 0 wraca od razu. Zwraca, czy
 * była zmiana.
 */
async function waitForChange(runtime: AgentsRuntime, waitS: number, context: ToolContext): Promise<boolean> {
  const { store, settings } = runtime;
  const before = snapshot(store.all(context.clock.now()));
  if (waitS <= 0 || before.length === 0) return false;
  const begin = context.clock.monotonicNow();
  const deadline = begin + waitS * 1000;
  for (;;) {
    const remaining = deadline - context.clock.monotonicNow();
    if (remaining <= 0) return false;
    context.emit(waitProgress((context.clock.monotonicNow() - begin) / 1000, waitS, waitMessage(store.all(context.clock.now()), (context.clock.monotonicNow() - begin) / 1000)));
    await sleep(Math.min(settings.LIST_POLL_MS, remaining), context.clock, context.signal);
    if (snapshot(store.all(context.clock.now())) !== before) return true;
  }
}

/** Odnośniki wykazu: `danaco://agents` i stan każdego agenta z wykazu. */
function listLinks(records: AgentRecord[]): ResultLink[] {
  return [
    { uri: URIS.agents, description: "agent list", mime: "text/markdown", name: "agent list" },
    ...records.map((record) => ({ uri: URIS.status(record.number), description: "state of agent #" + String(record.number), mime: "text/markdown", name: "agent " + String(record.number) + " — state" })),
  ];
}

/** Wykonanie `AgentList`. */
async function runList(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const runtime = runtimeOf(context);
  const { settings, store } = runtime;
  const state = choiceArgument(input, "state", Object.keys(LIST_FILTERS), "all");
  const waitS = Math.min(numberArgument(input, "wait_s", 0, 0, settings.LIST_WAIT_MAX_S), settings.WAIT_MAX_S);
  await waitForChange(runtime, waitS, context);
  const nowMs = context.clock.now();
  const records = selectAgents(store.all(nowMs), state);
  const text = listRender(state, records, store, settings, nowMs);
  return { view: listView(records, settings, nowMs, store), data: { state, agents: records, links: listLinks(records) }, text };
}

// --- Definicja narzędzia ---
/** Definicja `AgentList`. */
function agentListTool(settings: AgentsSettings): ToolDefinition {
  return {
    name: "AgentList",
    title: "List background agents",
    description: "Returns the list of background agents started by this session: number, state, goal, type, model, time, cost and result file.\n\n# Instructions\n- Use it after resuming the session, before starting another agent (write scopes) or when the agent number is unknown.\n- `state` filters the list: all, working, finished (ready or finished), failed or stopped.\n\nDo NOT use it for the result of one agent; `AgentResult` serves that.\n\nExamples: no arguments; state \"working\".",
    inputSchema: flatSchema({
      state: { type: "string", enum: Object.keys(LIST_FILTERS), default: "all", description: "Agent state filter: all, working, finished, failed (covers the error state) or stopped. Default: all." },
      wait_s: { type: "integer", minimum: 0, maximum: settings.WAIT_MAX_S, default: 0, description: "Longest wait for a state change of any agent of this session (s), at most " + String(settings.WAIT_MAX_S) + "; the list returns after a change or when the time passes, and 0 returns it at once. Default: 0." },
    }),
    sideEffects: "read",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: runList,
  };
}

export { agentListTool, listLinks, runList, snapshot, waitForChange, waitMessage };
