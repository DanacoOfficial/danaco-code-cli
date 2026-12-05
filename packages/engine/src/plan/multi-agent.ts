// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/plan/multi-agent.ts
// Responsibility:   moduł buduje plan dzielący cel na gałęzie wykonywane przez równoległych agentów oraz, dla szablonu three_subagents_with_critique, dodatkową gałąź krytyki, a następnie wykonuje ten plan, syntezując wyniki gałęzi w jeden plan wdrożenia. Uruchomienie agentów odbywa się za pośrednictwem portu WorkflowScriptApi sektora workflow, dzięki czemu moduł nie uruchamia agentów samodzielnie i pozostaje niezależny od środowiska wykonania.
// Dependencies:     moduł korzysta z konstruktorów wyniku err i ok oraz typu Result modułu shared, a także z typów współdzielonych sektora agentów opisujących plan wieloagentowy, gałąź planu, opcje agenta oraz port WorkflowScriptApi.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { err, ok } from "@danaco-code-cli/shared/index.ts";
import type { Result } from "@danaco-code-cli/shared/index.ts";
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

/** To opcje budowy planu wieloagentowego: cel, szablon, model oraz limity tur planu i gałęzi. */
interface MultiAgentPlanOptions {
  goal: string;
  template?: MultiAgentPlanTemplate;
  model?: string;
  maxTurns?: number;
  branchTurns?: number;
}

/** To wynik pojedynczej gałęzi planu: rola, tekst wyniku oraz status zakończenia agenta. */
interface BranchOutcome {
  role: string;
  text: string;
  status: AgentFinalStatus;
}

/** To wynik wykonania planu wieloagentowego: szablon, wyniki gałęzi, synteza, krytyka i limit tur. */
interface MultiAgentPlanResult {
  template: MultiAgentPlanTemplate;
  branches: BranchOutcome[];
  synthesis: string;
  critique?: string;
  maxTurns: number;
}

/** Domyślny szablon planu wieloagentowego stosowany, gdy opcje nie wskazują szablonu. */
const DEFAULT_TEMPLATE: MultiAgentPlanTemplate = "three_subagents_with_critique";

/** To domyślny limit tur całego planu wieloagentowego. */
const DEFAULT_PLAN_MAX_TURNS = 12;

/** To domyślny limit tur pojedynczej gałęzi planu. */
const DEFAULT_BRANCH_TURNS = 4;

/** To zalążek gałęzi planu: rola oraz zdanie wprowadzające kierujące pracą agenta. */
interface BranchSeed {
  role: string;
  lead: string;
}

/** Odwzorowanie szablonu planu na zestaw zalążków gałęzi, z których powstają gałęzie planu. */
const TEMPLATE_SEEDS: Record<MultiAgentPlanTemplate, BranchSeed[]> = {
  three_subagents_with_critique: [
    { role: "understand-code", lead: "Understand the codebase relevant to the goal and summarize how it works today." },
    { role: "files-to-change", lead: "Identify the exact files, functions, and symbols that must change." },
    { role: "risks", lead: "Identify risks, edge cases, and failure modes the plan must handle." },
  ],
  simple_plan: [{ role: "plan", lead: "Produce a concise, numbered, step-by-step implementation plan." }],
  visual_plan: [{ role: "visual-plan", lead: "Produce a diagram-oriented plan that shows components and their flow." }],
};

/** To zalążek gałęzi krytyki dołączanej do planu w szablonie three_subagents_with_critique. */
const CRITIC_SEED: BranchSeed = { role: "critic", lead: "Critique the synthesized plan for gaps, risks, and missing steps; propose fixes." };

/**
 * Składa prompt gałęzi z jej zdania wprowadzającego oraz treści celu planu.
 *
 * @param lead Zdanie wprowadzające gałęzi.
 * @param goal Treść celu planu.
 * @returns Prompt gałęzi przekazywany agentowi.
 */
function branchPrompt(lead: string, goal: string): string {
  return lead + "\n\nGoal: " + goal;
}

/**
 * Wyznacza opcje agenta dla gałęzi: przekazuje wskazany model, a w razie jego braku zwraca opcje puste.
 *
 * @param branch Gałąź planu, dla której wyznaczane są opcje agenta.
 * @returns Opcje agenta zawierające model gałęzi albo opcje puste.
 */
function branchOptions(branch: PlanBranch): WorkflowAgentOptions {
  return branch.model === undefined ? {} : { model: branch.model };
}

/** Zwraca limit tur co najmniej 1; wartość nieskończona lub nieliczbowa zastępuje wartością domyślną. */
function normalizeTurns(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.floor(value));
}

/**
 * Buduje plan wieloagentowy: wybiera gałęzie szablonu, ustawia limity tur planu i gałęzi oraz dołącza
 * gałąź krytyki wyłącznie dla szablonu three_subagents_with_critique.
 *
 * @param options Opcje budowy planu obejmujące cel, szablon, model oraz limity tur.
 * @returns Wynik zawierający zbudowany plan albo błąd, gdy cel jest pusty.
 * @throws PlanError przekazywany w wyniku błędu, gdy cel po usunięciu białych znaków jest pusty.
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

/**
 * Tworzy gałąź planu z zalążka: ustawia rolę, prompt zbudowany z celu, limit tur oraz, gdy podano,
 * wskazany model.
 *
 * @param seed Zalążek gałęzi obejmujący rolę i zdanie wprowadzające.
 * @param goal Treść celu planu.
 * @param model Opcjonalny model przypisywany gałęzi.
 * @param stopAfterTurns Limit tur gałęzi.
 * @returns Gałąź planu gotowa do wykonania.
 */
function toBranch(seed: BranchSeed, goal: string, model: string | undefined, stopAfterTurns: number): PlanBranch {
  const branch: PlanBranch = { role: seed.role, prompt: branchPrompt(seed.lead, goal), stopAfterTurns };
  if (model !== undefined) branch.model = model;
  return branch;
}

/**
 * Składa prompt syntezy z wyników gałęzi, grupując każdy wynik pod nagłówkiem odpowiadającym jego roli.
 *
 * @param results Wyniki gałęzi planu podlegające syntezie.
 * @returns Prompt syntezy przekazywany agentowi scalającemu wyniki w jeden plan.
 */
function synthesisPrompt(results: BranchOutcome[]): string {
  const sections = results.map((outcome) => "## " + outcome.role + "\n" + outcome.text);
  return "Synthesize a single implementation plan from the following parallel analyses.\n\n" + sections.join("\n\n");
}

/**
 * Wykonuje plan wieloagentowy: równolegle uruchamia gałęzie, syntezuje ich wyniki jednym agentem, a dla
 * szablonu z krytyką dołącza wynik gałęzi krytyki. Status każdej gałęzi pochodzi z wyniku agenta.
 *
 * @param plan Plan wieloagentowy przeznaczony do wykonania.
 * @param api Port WorkflowScriptApi udostępniający uruchamianie agentów oraz pracę równoległą.
 * @returns Obietnica rozwiązywana wynikiem wykonania planu wraz z wynikami gałęzi, syntezą i krytyką.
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
