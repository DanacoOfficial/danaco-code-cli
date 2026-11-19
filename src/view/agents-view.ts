// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Model widoku agentów w tle (AGENT_VIEW): stan, koszt i ponowienie. Buduje wiersze widoku i model
// kart z akcją ponowienia dla agentów w stanie końcowym; tryb zwięzły skraca zestaw pól.

import { cards, viewModel, withId } from "./builders.ts";
import type { Card, KeyValueEntry, Severity, ViewAction, ViewModel } from "./view-model.ts";
import type { AgentsViewRow } from "../agents/shared-types.ts";

const AGENT_VIEW_RELAUNCH_ENV_KEY = "DANACO_AGENT_VIEW_RELAUNCH";

const DEFAULT_RELAUNCH_TOOL = "AgentControl";

interface AgentViewSource {
  number: number;
  name: string;
  state: string;
  costUsd: number;
  running: boolean;
  final: boolean;
}

interface AgentsViewOptions {
  simple?: boolean;
  relaunchTool?: string;
}

function severityOfState(state: string, running: boolean): Severity {
  if (state === "error" || state === "failed") return "error";
  if (state === "stopped") return "warning";
  if (running) return "info";
  return "success";
}

/** Agent w stanie końcowym i bez żywego procesu nadaje się do ponowienia; pracujący nie. */
function toAgentsViewRows(sources: AgentViewSource[]): AgentsViewRow[] {
  return sources.map((source) => ({
    number: source.number,
    name: source.name,
    state: source.state,
    costUsd: source.costUsd,
    relaunchable: source.final && !source.running,
  }));
}

/** Odczyt znacznika ponowienia ze środowiska (jak consumeAgentViewRelaunchMarker); błędna wartość daje `undefined`. */
function consumeRelaunchMarker(env: Record<string, string | undefined>): number | undefined {
  const raw = env[AGENT_VIEW_RELAUNCH_ENV_KEY];
  if (raw === undefined) return undefined;
  const parsed = Number.parseInt(raw, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function relaunchAction(number: number, tool: string): ViewAction {
  return { id: "relaunch-" + String(number), label: "relaunch", intent: "primary", tool, args: { verb: "respawn", targets: [number] } };
}

function agentCard(source: AgentViewSource, options: AgentsViewOptions): Card {
  const severity = severityOfState(source.state, source.running);
  const fields: KeyValueEntry[] = [{ key: "state", value: source.state, severity }];
  if (options.simple !== true) fields.push({ key: "cost", value: source.costUsd.toFixed(2) + " USD" });
  const card: Card = { title: "agent #" + String(source.number) + ": " + (source.name || "-"), id: "agent-" + String(source.number), severity, fields };
  if (source.final && !source.running) card.actions = [relaunchAction(source.number, options.relaunchTool ?? DEFAULT_RELAUNCH_TOOL)];
  return card;
}

/** Model widoku agentów w tle: karty ze stanem, kosztem i akcją ponowienia. */
function agentsViewModel(sources: AgentViewSource[], options: AgentsViewOptions = {}): ViewModel {
  return viewModel(withId(cards(sources.map((source) => agentCard(source, options))), "agents-view"));
}

export {
  AGENT_VIEW_RELAUNCH_ENV_KEY,
  DEFAULT_RELAUNCH_TOOL,
  agentsViewModel,
  consumeRelaunchMarker,
  toAgentsViewRows,
};
export type { AgentViewSource, AgentsViewOptions };
