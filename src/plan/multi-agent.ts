// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Planowanie wieloagentowe: buduje i wykonuje gotowy plan z podziałem na równoległych agentów i
// krytyka (odpowiednik szablonu three_subagents_with_critique). Wykonanie odbywa się przez port
// WorkflowScriptApi (sektor workflow), więc moduł nie uruchamia agentów samodzielnie.

import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import type {
  AgentFinalStatus,
  MultiAgentPlan,
  MultiAgentPlanTemplate,
  PlanBranch,
  WorkflowAgentOptions,
  WorkflowScriptApi,
} from "../agents/shared-types.ts";

/** Błąd budowy planu; komunikat jest gotowy do pokazania modelowi. */
class PlanError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlanError";
  }
}

interface MultiAgentPlanOptions {
  goal: string;
  template?: MultiAgentPlanTemplate;
  model?: string;
  maxTurns?: number;
  branchTurns?: number;
}

interface BranchOutcome {
  role: string;
  text: string;
  status: AgentFinalStatus;
}

interface MultiAgentPlanResult {
  template: MultiAgentPlanTemplate;
  branches: BranchOutcome[];
  synthesis: string;
  critique?: string;
  maxTurns: number;
}

const DEFAULT_TEMPLATE: MultiAgentPlanTemplate = "three_subagents_with_critique";
const DEFAULT_PLAN_MAX_TURNS = 12;
const DEFAULT_BRANCH_TURNS = 4;

interface BranchSeed {
  role: string;
  lead: string;
}

const TEMPLATE_SEEDS: Record<MultiAgentPlanTemplate, BranchSeed[]> = {
  three_subagents_with_critique: [
    { role: "understand-code", lead: "Understand the codebase relevant to the goal and summarize how it works today." },
    { role: "files-to-change", lead: "Identify the exact files, functions, and symbols that must change." },
    { role: "risks", lead: "Identify risks, edge cases, and failure modes the plan must handle." },
  ],
  simple_plan: [{ role: "plan", lead: "Produce a concise, numbered, step-by-step implementation plan." }],
  visual_plan: [{ role: "visual-plan", lead: "Produce a diagram-oriented plan that shows components and their flow." }],
};

const CRITIC_SEED: BranchSeed = { role: "critic", lead: "Critique the synthesized plan for gaps, risks, and missing steps; propose fixes." };

function branchPrompt(lead: string, goal: string): string {
  return lead + "\n\nGoal: " + goal;
}

function branchOptions(branch: PlanBranch): WorkflowAgentOptions {
  return branch.model === undefined ? {} : { model: branch.model };
}

/** Zwraca limit tur co najmniej 1; wartość nieskończona lub nieliczbowa zastępuje wartością domyślną. */
function normalizeTurns(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.floor(value));
}

/**
 * Buduje plan: wybiera gałęzie szablonu, ustawia limity tur i dołącza krytyka tylko dla szablonu
 * three_subagents_with_critique. Pusty cel jest błędem.
 */
function buildMultiAgentPlan(options: MultiAgentPlanOptions): Result<MultiAgentPlan, PlanError> {
  const goal = options.goal.trim();
  if (goal === "") return err(new PlanError("A goal is required to build a multi-agent plan."));
  const template = options.template ?? DEFAULT_TEMPLATE;
  const maxTurns = normalizeTurns(options.maxTurns, DEFAULT_PLAN_MAX_TURNS);
  const stopAfterTurns = normalizeTurns(options.branchTurns, DEFAULT_BRANCH_TURNS);
  const branches: PlanBranch[] = TEMPLATE_SEEDS[template].map((seed) => toBranch(seed, goal, options.model, stopAfterTurns));
  const plan: MultiAgentPlan = { template, branches, maxTurns };
  if (template === "three_subagents_with_critique") plan.critic = toBranch(CRITIC_SEED, goal, options.model, stopAfterTurns);
  return ok(plan);
}

function toBranch(seed: BranchSeed, goal: string, model: string | undefined, stopAfterTurns: number): PlanBranch {
  const branch: PlanBranch = { role: seed.role, prompt: branchPrompt(seed.lead, goal), stopAfterTurns };
  if (model !== undefined) branch.model = model;
  return branch;
}

function synthesisPrompt(results: BranchOutcome[]): string {
  const sections = results.map((outcome) => "## " + outcome.role + "\n" + outcome.text);
  return "Synthesize a single implementation plan from the following parallel analyses.\n\n" + sections.join("\n\n");
}

/**
 * Wykonuje plan: równolegle uruchamia gałęzie, syntezuje wynik jednym agentem, a dla szablonu z
 * krytykiem dokłada przebieg krytyki. Status gałęzi pochodzi z wyniku agenta.
 */
async function runMultiAgentPlan(plan: MultiAgentPlan, api: WorkflowScriptApi): Promise<MultiAgentPlanResult> {
  const branches = await api.parallel(plan.branches, async (branch) => {
    const completion = await api.agent(branch.prompt, branchOptions(branch));
    return { role: branch.role, text: completion.text, status: completion.status } satisfies BranchOutcome;
  });
  const synthesis = await api.agent(synthesisPrompt(branches), {});
  const result: MultiAgentPlanResult = { template: plan.template, branches, synthesis: synthesis.text, maxTurns: plan.maxTurns };
  if (plan.critic !== undefined) {
    const critique = await api.agent(plan.critic.prompt + "\n\n## plan\n" + synthesis.text, branchOptions(plan.critic));
    result.critique = critique.text;
  }
  return result;
}

export {
  PlanError,
  DEFAULT_TEMPLATE,
  DEFAULT_PLAN_MAX_TURNS,
  DEFAULT_BRANCH_TURNS,
  TEMPLATE_SEEDS,
  branchPrompt,
  branchOptions,
  buildMultiAgentPlan,
  synthesisPrompt,
  runMultiAgentPlan,
};
export type { MultiAgentPlanOptions, BranchOutcome, MultiAgentPlanResult };
