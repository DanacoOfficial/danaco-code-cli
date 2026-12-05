// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/workflow/workflow-tool.ts
// Responsibility:   Moduł workflow-tool.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: tools/workflow/workflow-tool — narzędzie Workflow.
 *
 * Odpowiedzialność: moduł definiuje narzędzie Workflow: jedno wywołanie uruchamia zarejestrowany
 * skrypt orkiestracji przez pulę slotów, budżet całości i dziennik wyników, zwracając uchwyt
 * przebiegu, postęp i listę usterek.
 *
 * Zależności: moduł korzysta z konfiguracji Code CLI, z rejestru narzędzi, z typów sektora agentów
 * oraz z modułów środowiska skryptów workflow.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { join } from "node:path";
import { newId, toError } from "@danaco-code-cli/shared/index.ts";
import { defineGroup, readGroup } from "@danaco-code-cli/config/index.ts";
import type { EnvSource, Values } from "@danaco-code-cli/config/index.ts";
import { ToolError } from "../tool.ts";
import type { JsonSchemaObject, ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import { keyValue, viewModel, withId } from "../../view/index.ts";
import type { KeyValueEntry, Severity, ViewModel } from "../../view/index.ts";
import { SlotPool } from "../../workflow/concurrency.ts";
import { BudgetTracker, WorkflowBudgetExceededError } from "../../workflow/execution.ts";
import type { WorkflowAgentRunner } from "../../workflow/execution.ts";
import { DEFAULT_NODE_BUDGET } from "../../workflow/output-schema.ts";
import { ScriptRuntime } from "./script-runtime.ts";
import type { WorkflowProgress } from "./script-runtime.ts";
import { FileJournal, MemoryJournal, resumeState } from "./journal.ts";
import type {
  AgentAccounting,
  AgentCompletion,
  WorkflowBudget,
  WorkflowRunHandle,
  WorkflowScriptApi,
} from "../../agents/shared-types.ts";

/** Grupa WORKFLOW (zmienne DANACO_WORKFLOW_*); klucze są zarejestrowane w `registry-data.ts`. */
const WORKFLOW_SETTINGS = defineGroup("WORKFLOW", {
  MAX_CONCURRENT: { kind: "number", fallback: 4 },
  STAGGER_MS: { kind: "number", fallback: 0 },
  JOURNAL: { kind: "boolean", fallback: true },
  BUDGET_TOKENS: { kind: "number", fallback: 0 },
  BUDGET_USD: { kind: "number", fallback: 0 },
  SIZE_WARNING: { kind: "number", fallback: 32768 },
  OUTPUT_SCHEMA_MAX: { kind: "number", fallback: 16384 },
  STALL_RESTART_LIMIT: { kind: "number", fallback: 2 },
});

/**
 * Ustawienia narzędzia Workflow odczytane z grupy kluczy konfiguracji.
 */
type WorkflowSettings = Values<typeof WORKFLOW_SETTINGS.members>;

/**
 * Odczytuje ustawienia narzędzia Workflow ze zmiennych środowiskowych.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @returns Ustawienia narzędzia Workflow.
 */
function readWorkflowToolSettings(env: EnvSource): WorkflowSettings {
  return readGroup(WORKFLOW_SETTINGS, env);
}

/** Skrypt workflow: dostaje API skryptu i parametry wywołania, zwraca dowolny wynik. */
type WorkflowScript = (api: WorkflowScriptApi, params: Record<string, unknown>) => Promise<unknown>;

/**
 * Konfiguracja narzędzia Workflow: zarejestrowane skrypty oraz wykonawca agentów.
 */
interface WorkflowConfig {
  scripts?: Record<string, WorkflowScript>;
  runner?: WorkflowAgentRunner;
}

function emptyAccounting(): AgentAccounting {
  return {
    spent: { tokens: 0, costUsd: 0, toolCalls: 0, wallclockSeconds: 0 },
    usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, thinkingTokens: 0 },
    toolStats: [],
  };
}

const UNWIRED_RUNNER: WorkflowAgentRunner = {
  run: () =>
    Promise.resolve({
      status: "failed",
      childKind: "agent",
      text: "",
      accounting: emptyAccounting(),
      canContinueAgent: false,
      error: "workflow agent runner is not configured",
    } as AgentCompletion),
};

let scriptRegistry = new Map<string, WorkflowScript>();
let activeRunner: WorkflowAgentRunner = UNWIRED_RUNNER;

/** Integrator wpina rejestr skryptów i wykonawcę agentów przez tę funkcję. */
function configureWorkflow(config: WorkflowConfig): void {
  if (config.scripts !== undefined) scriptRegistry = new Map(Object.entries(config.scripts));
  if (config.runner !== undefined) activeRunner = config.runner;
}

/**
 * Przywraca stan początkowy narzędzia Workflow: rejestr skryptów jest pusty, a wykonawca agentów niepodłączony.
 */
function resetWorkflow(): void {
  scriptRegistry = new Map<string, WorkflowScript>();
  activeRunner = UNWIRED_RUNNER;
}

function stringArg(input: Record<string, unknown>, name: string): string {
  const value = input[name];
  if (typeof value !== "string" || value.trim().length === 0)
    throw new ToolError("invalid_argument", "Field " + name + " must be a non-empty string.");
  return value.trim();
}

function objectArg(input: Record<string, unknown>, name: string): Record<string, unknown> {
  const value = input[name];
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value))
    throw new ToolError("invalid_argument", "Field " + name + " must be an object.");
  return value as Record<string, unknown>;
}

function boolArg(input: Record<string, unknown>, name: string, fallback: boolean): boolean {
  const value = input[name];
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "boolean") throw new ToolError("invalid_argument", "Field " + name + " must be true or false.");
  return value;
}

function optNumberArg(input: Record<string, unknown>, name: string, low: number, high: number): number | undefined {
  const value = input[name];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value) || value < low || value > high)
    throw new ToolError("invalid_argument", "Field " + name + " must be a number from " + String(low) + " to " + String(high) + ".");
  return value;
}

async function requirePermission(context: ToolContext, input: Record<string, unknown>): Promise<void> {
  const decision = await context.permission({ tool: "Workflow", sideEffects: "exec", input });
  if (decision.behavior === "allow") return;
  const reason = decision.reason ?? (decision.behavior === "ask" ? "operator confirmation is required" : "denied by permission gate");
  throw new ToolError("permission", "Tool Workflow was not permitted: " + reason + ".", "Ask the operator to allow Workflow and call it again.");
}

function buildBudget(input: Record<string, unknown>, settings: WorkflowSettings): WorkflowBudget {
  const tokens = optNumberArg(input, "budgetTokens", 0, Number.MAX_SAFE_INTEGER) ?? settings.BUDGET_TOKENS;
  const usd = optNumberArg(input, "budgetUsd", 0, Number.MAX_SAFE_INTEGER) ?? settings.BUDGET_USD;
  const budget: WorkflowBudget = {};
  if (tokens > 0) budget.totalTokens = tokens;
  if (usd > 0) budget.totalCostUsd = usd;
  return budget;
}

function statusSeverity(status: WorkflowRunHandle["status"]): Severity {
  if (status === "failed") return "error";
  if (status === "stopped") return "warning";
  if (status === "done") return "success";
  return "info";
}

interface ExecOutcome {
  handle: WorkflowRunHandle;
  result?: unknown;
  failures: string[];
  error?: string;
}

async function execute(runtime: ScriptRuntime, script: WorkflowScript, params: Record<string, unknown>, workflowId: string): Promise<ExecOutcome> {
  try {
    const result = await script(runtime, params);
    return { handle: { workflowId, status: "done", progress: 1 }, result, failures: runtime.getFailures() };
  } catch (failure) {
    const stopped = failure instanceof WorkflowBudgetExceededError;
    return {
      handle: { workflowId, status: stopped ? "stopped" : "failed", progress: 1 },
      failures: runtime.getFailures(),
      error: toError(failure).message,
    };
  }
}

function progressView(workflowId: string, event: WorkflowProgress): ViewModel {
  const entry: KeyValueEntry = { key: event.kind, value: event.message };
  return viewModel(withId(keyValue([{ key: "workflow", value: workflowId }, entry]), "workflow-progress"));
}

function resultView(outcome: ExecOutcome, warnings: string[], agents: number, background: boolean): ViewModel {
  const entries: KeyValueEntry[] = [
    { key: "workflow", value: outcome.handle.workflowId },
    { key: "status", value: outcome.handle.status, severity: statusSeverity(outcome.handle.status) },
    { key: "mode", value: background ? "background" : "synchronous" },
    { key: "agents", value: String(agents) },
  ];
  if (outcome.error !== undefined) entries.push({ key: "error", value: outcome.error, severity: "error" });
  for (const warning of warnings) entries.push({ key: "warning", value: warning, severity: "warning" });
  for (const failure of outcome.failures) entries.push({ key: "failure", value: failure, severity: "warning" });
  return viewModel(withId(keyValue(entries), "workflow"));
}

function makeJournal(settings: WorkflowSettings, sessionDir: string, workflowId: string): FileJournal | MemoryJournal {
  if (!settings.JOURNAL) return new MemoryJournal();
  return new FileJournal(join(sessionDir, "workflow", workflowId + ".jsonl"));
}

async function run(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const settings = readWorkflowToolSettings(context.env);
  const name = stringArg(input, "script");
  const script = scriptRegistry.get(name);
  if (script === undefined)
    throw new ToolError("not_found", "Unknown workflow script " + JSON.stringify(name) + ".", "Registered scripts: " + ([...scriptRegistry.keys()].join(", ") || "none") + ".");
  const params = objectArg(input, "params");
  await requirePermission(context, input);
  const background = boolArg(input, "background", true);
  const maxConcurrent = optNumberArg(input, "maxConcurrent", 1, 1000) ?? settings.MAX_CONCURRENT;
  const workflowId = newId("wf-");
  const warnings: string[] = [];
  const size = JSON.stringify(params).length + name.length;
  if (size > settings.SIZE_WARNING) warnings.push("workflow input is " + String(size) + " chars, over the size warning of " + String(settings.SIZE_WARNING));
  const gate = new SlotPool({ maxConcurrent, staggerMs: settings.STAGGER_MS });
  const budget = new BudgetTracker(buildBudget(input, settings));
  const journal = makeJournal(settings, context.session.dir, workflowId);
  const resume = resumeState(await journal.completed());
  const runtime = new ScriptRuntime({
    runner: activeRunner,
    gate,
    journal,
    budget,
    signal: context.signal,
    stallRestartLimit: settings.STALL_RESTART_LIMIT,
    schemaLimits: { maxChars: settings.OUTPUT_SCHEMA_MAX, maxNodes: DEFAULT_NODE_BUDGET },
    resume,
    onProgress: (event) => context.emit(progressView(workflowId, event)),
  });
  const outcome = await execute(runtime, script, params, workflowId);
  const view = resultView(outcome, warnings, runtime.getAgentCount(), background);
  return { view, data: { handle: outcome.handle, result: outcome.result, warnings, failures: outcome.failures } };
}

const SCRIPT_PROPERTY = { type: "string" as const, minLength: 1, description: "Registered workflow script name. Built-ins: fanout (params.prompts), pipeline (params.steps), critique (params.prompt, params.variants). Default: none (required)." };

const INPUT_SCHEMA: JsonSchemaObject = {
  type: "object",
  properties: {
    script: SCRIPT_PROPERTY,
    params: { type: "object", description: "Parameters passed to the workflow script. Default: {}." },
    background: { type: "boolean", description: "Run the orchestration in the background with progress. Default: true." },
    maxConcurrent: { type: "integer", minimum: 1, maximum: 1000, description: "Slot pool size overriding the configured default." },
    budgetTokens: { type: "integer", minimum: 0, description: "Whole-workflow token budget; 0 means no limit." },
    budgetUsd: { type: "number", minimum: 0, description: "Whole-workflow cost budget in USD; 0 means no limit." },
  },
  required: ["script"],
  additionalProperties: false,
};

/** Definicja narzędzia Workflow rejestrowana przez integratora w rejestrze narzędzi. */
const workflowTool: ToolDefinition = {
  name: "Workflow",
  title: "Workflow",
  description: "Run a registered multi-agent orchestration script with a slot pool, whole-workflow budget and a disk journal.",
  inputSchema: INPUT_SCHEMA,
  sideEffects: "exec",
  run,
};

export { WORKFLOW_SETTINGS, configureWorkflow, readWorkflowToolSettings, resetWorkflow, workflowTool };
export type { WorkflowConfig, WorkflowScript, WorkflowSettings };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
