// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Rdzeń wykonania workflow: budżet całości przerywający pracę po przekroczeniu, wykrywanie zastoju
// z ponowieniami, strategie wachlarza, pipeline i rotacji oraz wykonawca agenta dla orkiestratora.

import { toError } from "../shared/index.ts";
import { enforceOutputSchema, validateOutputSchema } from "./output-schema.ts";
import type { SchemaLimits } from "./output-schema.ts";
import { clampTools } from "./tool-clamp.ts";
import type { ToolPolicy } from "./tool-clamp.ts";
import type { ExecutorPort } from "./orchestrator.ts";
import type { AgentNode } from "./types.ts";
import type { Budget } from "../agents/types.ts";
import type {
  AgentCompletion,
  ConcurrencyGate,
  EffortSetting,
  OutputSchema,
  StallSignal,
  ToolClamp,
  WorkflowBudget,
} from "../agents/shared-types.ts";

interface BudgetSnapshot {
  tokens: number;
  costUsd: number;
  agents: number;
}

/** Przerwanie całego workflow po przekroczeniu budżetu tokenów, kosztu albo liczby agentów. */
class WorkflowBudgetExceededError extends Error {
  readonly spent: BudgetSnapshot;
  readonly budget: WorkflowBudget;
  constructor(spent: BudgetSnapshot, budget: WorkflowBudget) {
    super("Workflow budget exceeded: spent " + spent.tokens + " tokens, " + spent.costUsd.toFixed(4) + " USD across " + spent.agents + " agents");
    this.name = "WorkflowBudgetExceededError";
    this.spent = spent;
    this.budget = budget;
  }
}

function usageTokens(usage: AgentCompletion["accounting"]["usage"]): number {
  return usage.inputTokens + usage.outputTokens + usage.cacheCreationTokens + usage.thinkingTokens;
}

/** Licznik zużycia całego workflow; wartość miary równa zeru albo brak oznacza brak jej limitu. */
class BudgetTracker {
  private tokens = 0;
  private costUsd = 0;
  private agents = 0;
  constructor(private readonly budget: WorkflowBudget) {}

  beforeAgent(): void {
    this.agents += 1;
    this.assertWithin();
  }

  charge(completion: AgentCompletion): void {
    this.tokens += usageTokens(completion.accounting.usage);
    this.costUsd += completion.accounting.spent.costUsd;
  }

  snapshot(): BudgetSnapshot {
    return { tokens: this.tokens, costUsd: this.costUsd, agents: this.agents };
  }

  private assertWithin(): void {
    const budget = this.budget;
    const overAgents = budget.agentCount !== undefined && budget.agentCount > 0 && this.agents > budget.agentCount;
    const overTokens = budget.totalTokens !== undefined && budget.totalTokens > 0 && this.tokens >= budget.totalTokens;
    const overCost = budget.totalCostUsd !== undefined && budget.totalCostUsd > 0 && this.costUsd >= budget.totalCostUsd;
    if (overAgents || overTokens || overCost) throw new WorkflowBudgetExceededError(this.snapshot(), budget);
  }
}

type StallKind = StallSignal["kind"];
type StallDetector = (completion: AgentCompletion) => StallKind | undefined;

const defaultStallDetector: StallDetector = (completion) => {
  if (completion.status === "stopped") return "stalled";
  if (completion.status === "failed" && /reply|lost|no response|timed out/i.test(completion.error ?? "")) return "reply-lost";
  return undefined;
};

interface StallPolicy {
  restartLimit: number;
  detect?: StallDetector;
}

interface RestartOutcome {
  completion: AgentCompletion;
  stalls: StallSignal[];
}

/** Uruchamia agenta z ponowieniami przy zastoju; po wyczerpaniu limitu zwraca ostatni wynik. */
async function runWithRestart(run: () => Promise<AgentCompletion>, policy: StallPolicy): Promise<RestartOutcome> {
  const detect = policy.detect ?? defaultStallDetector;
  const limit = policy.restartLimit > 0 ? policy.restartLimit : 0;
  const stalls: StallSignal[] = [];
  for (let restarts = 0; ; restarts += 1) {
    const completion = await run();
    const kind = detect(completion);
    if (kind === undefined) return { completion, stalls };
    if (restarts >= limit) {
      stalls.push({ kind, restarts });
      return { completion, stalls };
    }
    stalls.push({ kind, restarts: restarts + 1 });
  }
}

/** Zbiera wyniki slotów; błąd budżetu przerywa całość, inny błąd zgłasza pierwszą przyczynę. */
function collectResults<R>(settled: PromiseSettledResult<R>[]): R[] {
  let budgetError: WorkflowBudgetExceededError | undefined;
  let firstError: unknown;
  for (const outcome of settled) {
    if (outcome.status !== "rejected") continue;
    if (outcome.reason instanceof WorkflowBudgetExceededError) budgetError ??= outcome.reason;
    else if (firstError === undefined) firstError = outcome.reason;
  }
  if (budgetError !== undefined) throw budgetError;
  if (firstError !== undefined) throw toError(firstError);
  return settled.map((outcome) => (outcome as PromiseFulfilledResult<R>).value);
}

/** Wachlarz: uruchamia kroki równolegle przez pulę slotów i czeka na dokończenie wszystkich. */
async function runFanout<R>(steps: ReadonlyArray<() => Promise<R>>, gate: ConcurrencyGate): Promise<R[]> {
  const settled = await Promise.allSettled(steps.map((step) => gate.inSlot(step)));
  await gate.join();
  return collectResults(settled);
}

/** Pipeline bez bariery: kolejny krok dostaje wynik poprzedniego, wyniki zbierane po kolei. */
async function runSequence<T, R>(items: readonly T[], run: (item: T, previous: R | undefined) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let previous: R | undefined;
  for (const item of items) {
    const value = await run(item, previous);
    out.push(value);
    previous = value;
  }
  return out;
}

/** Rotacja: kroki wykonywane po kolei przez zadaną liczbę rund, każdy dostaje wynik poprzednika. */
async function runRoundRobin<R>(steps: ReadonlyArray<(previous: R | undefined) => Promise<R>>, rounds: number): Promise<R[]> {
  const out: R[] = [];
  let previous: R | undefined;
  const total = rounds > 0 ? rounds : 1;
  for (let round = 0; round < total; round += 1)
    for (const step of steps) {
      const value = await step(previous);
      out.push(value);
      previous = value;
    }
  return out;
}

interface WorkflowAgentRequest {
  prompt: string;
  role?: string;
  modelCode?: string;
  model?: string;
  effort?: EffortSetting;
  budget?: Budget;
  tools?: string[];
  disallowedTools?: string[];
  bashCommandClamp?: string[];
  outputSchema?: OutputSchema;
}

interface WorkflowAgentRunner {
  run(request: WorkflowAgentRequest, signal: AbortSignal): Promise<AgentCompletion>;
}

interface AgentExecutorDeps {
  runner: WorkflowAgentRunner;
  gate?: ConcurrencyGate;
  budget: BudgetTracker;
  signal: AbortSignal;
  stallRestartLimit: number;
  schemaLimits: SchemaLimits;
  clamp?: ToolClamp;
  outputSchema?: OutputSchema;
}

function resolveClamp(request: WorkflowAgentRequest, clamp: ToolClamp | undefined): WorkflowAgentRequest {
  if (clamp === undefined) return request;
  const base: ToolPolicy = {};
  if (request.tools !== undefined) base.tools = request.tools;
  if (request.disallowedTools !== undefined) base.disallowedTools = request.disallowedTools;
  if (request.bashCommandClamp !== undefined) base.bashCommandClamp = request.bashCommandClamp;
  const result = clampTools(base, clamp);
  if (!result.ok) throw result.error;
  const next: WorkflowAgentRequest = { ...request };
  next.tools = result.value.tools ?? request.tools ?? [];
  if (result.value.disallowedTools !== undefined) next.disallowedTools = result.value.disallowedTools;
  if (result.value.bashCommandClamp !== undefined) next.bashCommandClamp = result.value.bashCommandClamp;
  return next;
}

/** Wykonuje jednego agenta pod kontrolą budżetu, slotu, ponowień, clampu i schematu wyjścia. */
async function runManagedAgent(request: WorkflowAgentRequest, deps: AgentExecutorDeps): Promise<AgentCompletion> {
  deps.budget.beforeAgent();
  const resolved = resolveClamp(request, deps.clamp);
  if (deps.outputSchema !== undefined) {
    const sized = validateOutputSchema(deps.outputSchema, deps.schemaLimits);
    if (!sized.ok) throw sized.error;
  }
  const core = (): Promise<RestartOutcome> => runWithRestart(() => deps.runner.run(resolved, deps.signal), { restartLimit: deps.stallRestartLimit });
  const outcome = deps.gate !== undefined ? await deps.gate.inSlot(core) : await core();
  deps.budget.charge(outcome.completion);
  if (deps.outputSchema !== undefined && outcome.completion.status === "completed") {
    const enforced = enforceOutputSchema(outcome.completion.text, deps.outputSchema);
    if (!enforced.ok) throw enforced.error;
    return { ...outcome.completion, structured: enforced.value };
  }
  return outcome.completion;
}

function nodeRequest(node: AgentNode, outputSchema: OutputSchema | undefined): WorkflowAgentRequest {
  const request: WorkflowAgentRequest = { prompt: node.prompt, role: node.role, modelCode: node.modelCode };
  if (node.budget !== undefined) request.budget = node.budget;
  if (node.tools !== undefined) request.tools = node.tools;
  if (outputSchema !== undefined) request.outputSchema = outputSchema;
  return request;
}

/** Buduje wykonawcę węzłów agenta dla orkiestratora, z pełną kontrolą budżetu i współbieżności. */
function createAgentExecutor(deps: AgentExecutorDeps): ExecutorPort {
  return {
    runAgent: (node) => runManagedAgent(nodeRequest(node, deps.outputSchema), deps),
  };
}

export {
  BudgetTracker,
  WorkflowBudgetExceededError,
  collectResults,
  createAgentExecutor,
  defaultStallDetector,
  runFanout,
  runManagedAgent,
  runRoundRobin,
  runSequence,
  runWithRestart,
  usageTokens,
};
export type {
  AgentExecutorDeps,
  BudgetSnapshot,
  RestartOutcome,
  StallDetector,
  StallPolicy,
  WorkflowAgentRequest,
  WorkflowAgentRunner,
};
