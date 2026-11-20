// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Tryb ultraplan (teleport): rozkłada cel na kilka równoległych kontekstów planujących i scala je
// w jeden plan. Wykonanie odbywa się przez port WorkflowScriptApi (sektor workflow); teleport
// oznacza plan zdolny do przekazania między wykonaniem zdalnym a lokalnym.

import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import { PlanError } from "./multi-agent.ts";
import type { BranchOutcome } from "./multi-agent.ts";
import type { PlanBranch, UltraplanRequest, WorkflowScriptApi } from "../agents/shared-types.ts";

const DEFAULT_ULTRAPLAN_CONTEXTS = 3;
const ULTRAPLAN_MAX_CONTEXTS = 8;
const ULTRAPLAN_MAX_TURNS = 16;
const DEFAULT_CONTEXT_TURNS = 5;

interface UltraplanLayout {
  goal: string;
  contexts: PlanBranch[];
  teleport: boolean;
  maxTurns: number;
}

interface UltraplanResult {
  goal: string;
  teleport: boolean;
  contexts: BranchOutcome[];
  merged: string;
  maxTurns: number;
}

function contextPrompt(index: number, total: number, teleport: boolean, goal: string): string {
  const slice = "Plan aspect " + (index + 1) + " of " + total + " for the goal; take an independent slice and go deep.";
  const mode = teleport ? " Teleport mode: keep the plan portable between remote and local execution." : "";
  return slice + mode + "\n\nGoal: " + goal;
}

/**
 * Buduje układ ultraplanu: ogranicza liczbę kontekstów do `[1, ULTRAPLAN_MAX_CONTEXTS]`, nadaje role
 * i prompty. Pusty cel jest błędem.
 */
function buildUltraplan(request: UltraplanRequest): Result<UltraplanLayout, PlanError> {
  const goal = request.goal.trim();
  if (goal === "") return err(new PlanError("A goal is required to build an ultraplan."));
  const requested = Number.isFinite(request.parallelContexts) ? Math.floor(request.parallelContexts) : DEFAULT_ULTRAPLAN_CONTEXTS;
  const total = Math.min(ULTRAPLAN_MAX_CONTEXTS, Math.max(1, requested));
  const contexts: PlanBranch[] = [];
  for (let index = 0; index < total; index += 1)
    contexts.push({ role: "context-" + (index + 1), prompt: contextPrompt(index, total, request.teleport, goal), stopAfterTurns: DEFAULT_CONTEXT_TURNS });
  return ok({ goal, contexts, teleport: request.teleport, maxTurns: ULTRAPLAN_MAX_TURNS });
}

function mergePrompt(goal: string, results: BranchOutcome[]): string {
  const sections = results.map((outcome) => "## " + outcome.role + "\n" + outcome.text);
  return "Merge these parallel planning contexts into one coherent plan for the goal.\n\nGoal: " + goal + "\n\n" + sections.join("\n\n");
}

/**
 * Wykonuje układ: równolegle uruchamia konteksty planujące i scala je jednym agentem. Status
 * kontekstu pochodzi z wyniku agenta.
 */
async function runUltraplan(layout: UltraplanLayout, api: WorkflowScriptApi): Promise<UltraplanResult> {
  const contexts = await api.parallel(layout.contexts, async (branch) => {
    const completion = await api.agent(branch.prompt, branch.model === undefined ? {} : { model: branch.model });
    return { role: branch.role, text: completion.text, status: completion.status } satisfies BranchOutcome;
  });
  const merged = await api.agent(mergePrompt(layout.goal, contexts), {});
  return { goal: layout.goal, teleport: layout.teleport, contexts, merged: merged.text, maxTurns: layout.maxTurns };
}

export {
  DEFAULT_ULTRAPLAN_CONTEXTS,
  ULTRAPLAN_MAX_CONTEXTS,
  ULTRAPLAN_MAX_TURNS,
  DEFAULT_CONTEXT_TURNS,
  contextPrompt,
  buildUltraplan,
  mergePrompt,
  runUltraplan,
};
export type { UltraplanLayout, UltraplanResult };
