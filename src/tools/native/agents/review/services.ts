// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { JsonSchemaObject, ToolContext } from "../../core/index.ts";

/** Nazwa interfejsu programu `agents` w `context.service`; podłącza go integrator. */
const AGENTS_SERVICE = "agents";

interface AgentRecord {
  number: number;
  active: boolean;
  directory: string;
  worktree: string | null;
  branch: string | null;
  writeScope: readonly string[];
}

interface PanelRequest {
  task: string;
  description: string;
  type: "weryfikator";
  directory: string;
  resultSchema: JsonSchemaObject;
  model?: string;
  effort?: string;
  maxTurns?: number;
  budgetUsd?: number;
  signal: AbortSignal;
  onProgress?: (note: string) => void;
}

interface PanelOutcome {
  number: number;
  state: "done" | "error" | "stopped";
  text: string;
  result: unknown;
  costUsd: number;
}

/** Wąski interfejs programu `agents`: stan agenta oraz przebieg agenta tylko do odczytu do końca tury. */
interface AgentsService {
  describe(number: number): AgentRecord | undefined;
  run(request: PanelRequest): Promise<PanelOutcome>;
  handback?(number: number, path: string): void;
}

function agentsService(context: ToolContext): AgentsService {
  return context.service<AgentsService>(AGENTS_SERVICE);
}

function optionalAgents(context: ToolContext): AgentsService | null {
  try {
    return agentsService(context);
  } catch {
    return null;
  }
}

/** Liczba z ustawienia Operatora `DANACO_TOOLS_AGENTS_<NAZWA>`; wartość błędna daje wartość domyślną. */
function agentsSetting(context: ToolContext, name: string, fallback: number): number {
  const raw = context.env["DANACO_TOOLS_AGENTS_" + name];
  const value = raw === undefined || raw.trim() === "" ? Number.NaN : Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

function agentsFlag(context: ToolContext, name: string, fallback: boolean): boolean {
  const raw = context.env["DANACO_TOOLS_AGENTS_" + name]?.trim().toLowerCase();
  if (raw === undefined || raw === "") return fallback;
  return raw === "1" || raw === "true" || raw === "yes";
}

export { AGENTS_SERVICE, agentsService, optionalAgents, agentsSetting, agentsFlag };
export type { AgentRecord, PanelRequest, PanelOutcome, AgentsService };
