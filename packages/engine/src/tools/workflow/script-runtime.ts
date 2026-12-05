// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/workflow/script-runtime.ts
// Responsibility:   Moduł script-runtime.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: tools/workflow/script-runtime — środowisko uruchomieniowe skryptu workflow.
 *
 * Odpowiedzialność: moduł udostępnia skryptowi workflow funkcje agent, parallel, pipeline, phase i
 * log oparte na puli slotów, budżecie całości i dzienniku wyników, a także gotowe wzorce jakości.
 *
 * Zależności: moduł korzysta z funkcji współdzielonych Code CLI, z typów sektora agentów oraz z
 * modułów dziennika, budżetu i jakości workflow.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { newId, toError } from "@danaco-code-cli/shared/index.ts";
import type { AgentId } from "../../agents/types.ts";
import { WorkflowBudgetExceededError, runFanout, runManagedAgent, runSequence } from "../../workflow/execution.ts";
import type { AgentExecutorDeps, WorkflowAgentRunner } from "../../workflow/execution.ts";
import type { BudgetTracker } from "../../workflow/execution.ts";
import { validateOutputSchema } from "../../workflow/output-schema.ts";
import type { SchemaLimits } from "../../workflow/output-schema.ts";
import { adversarialVerify, completenessCritic, judgePanel } from "../../workflow/quality.ts";
import type { Judgment, JudgePort } from "../../workflow/quality.ts";
import type { ResumeState } from "./journal.ts";
import type {
  AgentCompletion,
  ConcurrencyGate,
  JournalPort,
  OutputSchema,
  ToolClamp,
  WorkflowAgentOptions,
  WorkflowScriptApi,
} from "../../agents/shared-types.ts";

/**
 * Zdarzenie postępu workflow: rodzaj (faza albo wpis dziennika), komunikat oraz opcjonalny indeks.
 */
interface WorkflowProgress {
  kind: "phase" | "log";
  message: string;
  index?: number;
}

/**
 * Zależności środowiska skryptu workflow: wykonawca agentów, bramka współbieżności, dziennik wyników,
 * śledzenie budżetu, sygnał przerwania, limit wznowień po przestoju, limity schematów oraz stan wznowienia.
 */
interface ScriptRuntimeDeps {
  runner: WorkflowAgentRunner;
  gate: ConcurrencyGate;
  journal: JournalPort;
  budget: BudgetTracker;
  signal: AbortSignal;
  stallRestartLimit: number;
  schemaLimits: SchemaLimits;
  resume: ResumeState;
  clamp?: ToolClamp;
  onProgress?: (event: WorkflowProgress) => void;
  newAgentId?: () => AgentId;
}

/**
 * Łączy dwa ograniczenia narzędzi, sumując listy wyłączonych narzędzi i ograniczeń poleceń powłoki.
 *
 * @param base Ograniczenie podstawowe.
 * @param extra Ograniczenie dodatkowe.
 * @returns Ograniczenie złożone albo undefined, gdy żadne nie jest zdefiniowane.
 */
function mergeClamp(base: ToolClamp | undefined, extra: ToolClamp | undefined): ToolClamp | undefined {
  if (base === undefined) return extra;
  if (extra === undefined) return base;
  const clamp: ToolClamp = {};
  const disallowed = [...(base.disallowedTools ?? []), ...(extra.disallowedTools ?? [])];
  const bash = [...(base.bashCommandClamp ?? []), ...(extra.bashCommandClamp ?? [])];
  if (disallowed.length > 0) clamp.disallowedTools = disallowed;
  if (bash.length > 0) clamp.bashCommandClamp = bash;
  return clamp;
}

/**
 * Odczytuje ocenę z zakończenia pracy agenta. Wynik uporządkowany ma pierwszeństwo; w jego
 * braku ocena wynika z treści odpowiedzi.
 *
 * @param completion Zakończenie pracy agenta.
 * @returns Ocena z rozstrzygnięciem i uzasadnieniem.
 */
function parseJudgment(completion: AgentCompletion): Judgment {
  const structured = completion.structured;
  if (structured !== null && typeof structured === "object") {
    const record = structured as Record<string, unknown>;
    const approved = record["approved"] === true;
    const reason = typeof record["reason"] === "string" ? record["reason"] : completion.text;
    return { approved, reason };
  }
  const approved = /\b(approve|approved|pass|yes)\b/i.test(completion.text);
  return { approved, reason: completion.text };
}

/** Implementacja `WorkflowScriptApi`; każde agent() przechodzi przez journal, budżet i schemat wyjścia. */
class ScriptRuntime implements WorkflowScriptApi {
  private callCounter = 0;
  private phaseCounter = 0;
  private readonly failures: string[] = [];
  private readonly deps: ScriptRuntimeDeps;

  constructor(deps: ScriptRuntimeDeps) {
    this.deps = deps;
  }

  async agent(prompt: string, options: WorkflowAgentOptions = {}): Promise<AgentCompletion> {
    const call = this.callCounter + 1;
    this.callCounter = call;
    if (this.deps.resume.results.has(call)) return this.deps.resume.results.get(call) as AgentCompletion;
    if (options.outputSchema !== undefined) {
      const sized = validateOutputSchema(options.outputSchema, this.deps.schemaLimits);
      if (!sized.ok) throw sized.error;
    }
    const agentId = (this.deps.newAgentId ?? ((): AgentId => newId("wf-agent-")))();
    await this.deps.journal.appendStarted(call);
    try {
      const completion = await runManagedAgent(this.requestOf(prompt, options), this.executorDeps(options));
      await this.deps.journal.appendResult(call, agentId, completion);
      return completion;
    } catch (failure) {
      if (failure instanceof WorkflowBudgetExceededError) throw failure;
      const message = toError(failure).message;
      this.failures.push("agent[" + call + "] failed: " + message);
      await this.deps.journal.appendFailed(call, message);
      throw failure;
    }
  }

  async parallel<T, R>(items: readonly T[], run: (item: T) => Promise<R>): Promise<R[]> {
    const steps = items.map((item) => (): Promise<R> => run(item));
    return runFanout(steps, this.deps.gate);
  }

  pipeline<T, R>(items: readonly T[], run: (item: T, previous: R | undefined) => Promise<R>): Promise<R[]> {
    return runSequence(items, run);
  }

  async phase(name: string, run: () => Promise<void>): Promise<void> {
    const index = this.phaseCounter + 1;
    this.phaseCounter = index;
    this.emit({ kind: "phase", message: name, index });
    await run();
  }

  log(text: string): void {
    this.emit({ kind: "log", message: text });
  }

  judgePanel(prompt: string, judges: JudgePort[], threshold: number): Promise<boolean> {
    return judgePanel(prompt, judges, threshold);
  }

  adversarialVerify(claim: string, refuters: JudgePort[], majority: number): Promise<boolean> {
    return adversarialVerify(claim, refuters, majority);
  }

  completenessCritic(output: string, critic: JudgePort): Promise<Judgment> {
    return completenessCritic(output, critic);
  }

  /** Buduje sędziego z agenta: instrukcja i prompt dają strukturalny werdykt {approved, reason}. */
  agentJudge(instruction: string, options: WorkflowAgentOptions = {}): JudgePort {
    return {
      judge: async (prompt) => parseJudgment(await this.agent(instruction + "\n\n" + prompt, options)),
    };
  }

  getFailures(): string[] {
    return [...this.failures];
  }

  getAgentCount(): number {
    return this.deps.budget.snapshot().agents;
  }

  private emit(event: WorkflowProgress): void {
    if (this.deps.onProgress !== undefined) this.deps.onProgress(event);
  }

  private requestOf(prompt: string, options: WorkflowAgentOptions): Parameters<typeof runManagedAgent>[0] {
    const request: Parameters<typeof runManagedAgent>[0] = { prompt };
    if (options.model !== undefined) request.model = options.model;
    if (options.effort !== undefined) request.effort = options.effort;
    if (options.budget !== undefined) request.budget = options.budget;
    if (options.tools !== undefined) request.tools = options.tools;
    if (options.outputSchema !== undefined) request.outputSchema = options.outputSchema;
    return request;
  }

  private executorDeps(options: WorkflowAgentOptions): AgentExecutorDeps {
    const deps: AgentExecutorDeps = {
      runner: this.deps.runner,
      budget: this.deps.budget,
      signal: this.deps.signal,
      stallRestartLimit: this.deps.stallRestartLimit,
      schemaLimits: this.deps.schemaLimits,
    };
    const clamp = mergeClamp(this.deps.clamp, options.clamp);
    if (clamp !== undefined) deps.clamp = clamp;
    if (options.outputSchema !== undefined) deps.outputSchema = options.outputSchema;
    return deps;
  }
}

export { ScriptRuntime, mergeClamp, parseJudgment };
export type { ScriptRuntimeDeps, WorkflowProgress };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
