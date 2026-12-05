// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/workflow/execution.ts
// Responsibility:   moduł prowadzi wykonanie agentów workflow pod kontrolą budżetu całości przerywającego pracę po przekroczeniu limitu tokenów, kosztu albo liczby agentów, wykrywa zastój agenta i ponawia go do zadanego limitu, realizuje strategie wachlarza, pipeline'u i rotacji oraz udostępnia wykonawcę węzła agenta dla orkiestratora z zawężeniem narzędzi i wymuszeniem schematu wyjścia.
// Dependencies:     moduł korzysta z funkcji toError modułu shared, funkcji enforceOutputSchema i validateOutputSchema oraz typu SchemaLimits modułu output-schema, funkcji clampTools i typu ToolPolicy modułu tool-clamp, typu ExecutorPort modułu orchestrator, typu AgentNode modułu types, typu Budget modułu agents/types oraz typów współdzielonych modułu agents/shared-types.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { toError } from "@danaco-code-cli/shared/index.ts";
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

/** To migawka zużycia workflow: łączna liczba tokenów, koszt w dolarach oraz liczba uruchomionych agentów. */
interface BudgetSnapshot {
  tokens: number;
  costUsd: number;
  agents: number;
}

/** To błąd przerwania całego workflow po przekroczeniu budżetu tokenów, kosztu albo liczby agentów. */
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

/**
 * Zwraca łączną liczbę tokenów zużytych przez agenta: wejściowych, wyjściowych, zapisu pamięci
 * podręcznej i rozumowania.
 */
function usageTokens(usage: AgentCompletion["accounting"]["usage"]): number {
  return usage.inputTokens + usage.outputTokens + usage.cacheCreationTokens + usage.thinkingTokens;
}

/**
 * To licznik zużycia całego workflow sumujący tokeny, koszt oraz liczbę agentów i egzekwujący budżet.
 * Wartość miary równa zeru albo brak miary oznacza brak limitu dla tej miary.
 */
class BudgetTracker {
  private tokens = 0;
  private costUsd = 0;
  private agents = 0;
  constructor(private readonly budget: WorkflowBudget) {}

  /**
   * Odnotowuje zamiar uruchomienia kolejnego agenta i sprawdza, czy budżet nie został przekroczony.
   *
   * @throws WorkflowBudgetExceededError, gdy po zwiększeniu liczby agentów budżet zostaje przekroczony.
   */
  beforeAgent(): void {
    this.agents += 1;
    this.assertWithin();
  }

  /**
   * Dolicza zużycie tokenów oraz koszt zakończonego agenta do sumy workflow.
   *
   * @param completion Zakończenie agenta wnoszące rozliczenie zużycia i kosztu.
   */
  charge(completion: AgentCompletion): void {
    this.tokens += usageTokens(completion.accounting.usage);
    this.costUsd += completion.accounting.spent.costUsd;
  }

  /**
   * Zwraca bieżącą migawkę zużycia workflow.
   *
   * @returns Migawka z liczbą tokenów, kosztem oraz liczbą agentów.
   */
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

/** To rodzaj sygnału zastoju wyprowadzony z typu sygnału zastoju współdzielonego. */
type StallKind = StallSignal["kind"];

/** Detektor zastoju: na podstawie zakończenia agenta zwraca rodzaj zastoju albo undefined, gdy zastoju brak. */
type StallDetector = (completion: AgentCompletion) => StallKind | undefined;

/** To domyślny detektor zastoju rozpoznający zatrzymanie agenta oraz utratę odpowiedzi po jej treści błędu. */
const defaultStallDetector: StallDetector = (completion) => {
  if (completion.status === "stopped") return "stalled";
  if (completion.status === "failed" && /reply|lost|no response|timed out/i.test(completion.error ?? "")) return "reply-lost";
  return undefined;
};

/** To polityka ponawiania przy zastoju: limit ponowień oraz opcjonalny detektor zastoju. */
interface StallPolicy {
  restartLimit: number;
  detect?: StallDetector;
}

/** To wynik uruchomienia z ponawianiem: końcowe zakończenie agenta oraz lista odnotowanych sygnałów zastoju. */
interface RestartOutcome {
  completion: AgentCompletion;
  stalls: StallSignal[];
}

/**
 * Uruchamia agenta z ponawianiem przy wykryciu zastoju, aż do wyczerpania limitu ponowień.
 *
 * @param run Wywołanie uruchamiające agenta i zwracające jego zakończenie.
 * @param policy Polityka ponawiania z limitem ponowień oraz opcjonalnym detektorem zastoju.
 * @returns Wynik z ostatnim zakończeniem agenta oraz listą odnotowanych sygnałów zastoju.
 * @remarks Po wyczerpaniu limitu zwracane jest ostatnie zakończenie bez dalszych ponowień.
 */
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

/**
 * Zbiera wyniki rozstrzygniętych slotów, rozróżniając przerwanie budżetowe od pozostałych błędów.
 *
 * @param settled Wyniki rozstrzygnięcia slotów.
 * @returns Lista wartości pomyślnie rozstrzygniętych slotów.
 * @throws WorkflowBudgetExceededError, gdy którykolwiek slot został przerwany z powodu budżetu.
 * @throws Error z pierwszej innej przyczyny odrzucenia, gdy nie wystąpiło przerwanie budżetowe.
 */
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

/**
 * Realizuje strategię wachlarza, uruchamiając kroki równolegle przez pulę slotów i czekając na dokończenie wszystkich.
 *
 * @param steps Kroki uruchamiane równolegle.
 * @param gate Pula slotów ograniczająca współbieżność kroków.
 * @returns Lista wyników kroków po dokończeniu wszystkich slotów.
 * @throws WorkflowBudgetExceededError albo Error zgodnie z zasadami zbierania wyników slotów.
 */
async function runFanout<R>(steps: ReadonlyArray<() => Promise<R>>, gate: ConcurrencyGate): Promise<R[]> {
  const settled = await Promise.allSettled(steps.map((step) => gate.inSlot(step)));
  await gate.join();
  return collectResults(settled);
}

/**
 * Realizuje pipeline bez bariery, w którym kolejny krok otrzymuje wynik poprzedniego, a wyniki zbierane są po kolei.
 *
 * @param items Elementy przetwarzane kolejno jako kroki pipeline'u.
 * @param run Wykonanie kroku dla elementu z wynikiem poprzedniego kroku bądź undefined dla pierwszego kroku.
 * @returns Lista wyników kroków w kolejności ich wykonania.
 */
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

/**
 * Realizuje rotację, w której kroki wykonywane są po kolei przez zadaną liczbę rund, a każdy krok otrzymuje wynik poprzednika.
 *
 * @param steps Kroki wykonywane kolejno w każdej rundzie; każdy otrzymuje wynik poprzedniego kroku.
 * @param rounds Liczba rund; wartość niedodatnia jest traktowana jako jedna runda.
 * @returns Lista wyników kroków ze wszystkich rund w kolejności ich wykonania.
 */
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

/** To żądanie uruchomienia agenta workflow: prompt, rola, model, wysiłek, budżet, narzędzia, zawężenia oraz schemat wyjścia. */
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

/** Kontrakt wykonawcy agenta workflow: uruchamia agenta dla żądania pod sygnałem przerwania i zwraca zakończenie. */
interface WorkflowAgentRunner {
  run(request: WorkflowAgentRequest, signal: AbortSignal): Promise<AgentCompletion>;
}

/** To zależności zarządzanego wykonania agenta: wykonawca, pula slotów, budżet, sygnał przerwania, limit ponowień, limity schematu, zawężenie narzędzi oraz schemat wyjścia. */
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

/**
 * Wykonuje jednego agenta pod kontrolą budżetu, puli slotów, ponawiania przy zastoju, zawężenia narzędzi oraz schematu wyjścia.
 *
 * @param request Żądanie uruchomienia agenta.
 * @param deps Zależności zarządzanego wykonania agenta.
 * @returns Zakończenie agenta; przy zdefiniowanym schemacie i statusie ukończenia zakończenie jest uzupełnione o strukturalny wynik.
 * @throws Błąd zawężenia narzędzi albo walidacji bądź naruszenia schematu wyjścia, a także WorkflowBudgetExceededError z kontroli budżetu.
 */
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

/**
 * Buduje wykonawcę węzłów agenta dla orkiestratora, obejmujący pełną kontrolę budżetu i współbieżności.
 *
 * @param deps Zależności zarządzanego wykonania agenta.
 * @returns Port wykonawcy uruchamiający węzeł agenta zgodnie z zarządzanym wykonaniem.
 */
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
