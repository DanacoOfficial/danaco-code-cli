// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wbudowane skrypty workflow dostępne od razu przez narzędzie Workflow, bez loadera z dysku: fan-out
// równoległy, pipeline sekwencyjny i wzorzec trzech wariantów z krytyką (three_subagents_with_critique).

import type { AgentCompletion, OutputSchema, WorkflowAgentOptions, WorkflowScriptApi } from "../../agents/shared-types.ts";

/** Skrypt workflow w kształcie oczekiwanym przez narzędzie: API skryptu plus parametry wywołania. */
type BuiltinWorkflowScript = (api: WorkflowScriptApi, params: Record<string, unknown>) => Promise<unknown>;

interface AgentSummary {
  status: AgentCompletion["status"];
  text: string;
  structured?: unknown;
}

function requireStringList(value: unknown, name: string): string[] {
  if (!Array.isArray(value) || value.length === 0 || !value.every((item) => typeof item === "string" && item.trim().length > 0))
    throw new Error("Field " + name + " must be a non-empty list of non-empty strings.");
  return (value as string[]).map((item) => item.trim());
}

function requireString(value: unknown, name: string): string {
  if (typeof value !== "string" || value.trim().length === 0) throw new Error("Field " + name + " must be a non-empty string.");
  return value.trim();
}

function optString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function optSchema(value: unknown): OutputSchema | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const source = value as Record<string, unknown>;
  const inner = source["schema"];
  if (typeof inner === "object" && inner !== null && !Array.isArray(inner))
    return { schema: inner as Record<string, unknown>, strict: source["strict"] === true };
  return { schema: source, strict: false };
}

function clampVariants(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 3;
  return Math.max(2, Math.min(6, Math.trunc(value)));
}

function buildOptions(model: string | undefined, schema: OutputSchema | undefined): WorkflowAgentOptions {
  const options: WorkflowAgentOptions = {};
  if (model !== undefined) options.model = model;
  if (schema !== undefined) options.outputSchema = schema;
  return options;
}

function summarize(completion: AgentCompletion): AgentSummary {
  const summary: AgentSummary = { status: completion.status, text: completion.text };
  if (completion.structured !== undefined) summary.structured = completion.structured;
  return summary;
}

/** Fan-out: każdy prompt trafia do osobnego agenta przez pulę slotów; zwraca wyniki w kolejności wejścia. */
const fanout: BuiltinWorkflowScript = async (api, params) => {
  const prompts = requireStringList(params["prompts"], "prompts");
  const options = buildOptions(optString(params["model"]), optSchema(params["outputSchema"]));
  const results = await api.parallel(prompts, (prompt) => api.agent(prompt, options));
  return { count: results.length, results: results.map(summarize) };
};

/** Pipeline: wynik kroku poprzedniego dołącza do promptu kroku następnego; zwraca wszystkie i ostatni. */
const pipeline: BuiltinWorkflowScript = async (api, params) => {
  const steps = requireStringList(params["steps"], "steps");
  const options = buildOptions(optString(params["model"]), undefined);
  const results = await api.pipeline(steps, (step, previous: AgentCompletion | undefined) =>
    api.agent(previous === undefined ? step : step + "\n\nPrevious step result:\n" + previous.text, options),
  );
  const last = results[results.length - 1];
  return { steps: results.map(summarize), final: last === undefined ? undefined : summarize(last) };
};

/** Trzy warianty z krytyką: N niezależnych wersji równolegle, potem jeden agent-krytyk wybiera najlepszą. */
const critique: BuiltinWorkflowScript = async (api, params) => {
  const prompt = requireString(params["prompt"], "prompt");
  const variants = clampVariants(params["variants"]);
  const options = buildOptions(optString(params["model"]), undefined);
  const attempts = Array.from({ length: variants }, (_unused, index) => prompt + "\n\n(Independent attempt " + String(index + 1) + " of " + String(variants) + ".)");
  const drafts: AgentCompletion[] = [];
  await api.phase("draft", async () => {
    const produced = await api.parallel(attempts, (attempt) => api.agent(attempt, options));
    drafts.push(...produced);
  });
  let verdict: AgentCompletion | undefined;
  await api.phase("critique", async () => {
    const joined = drafts.map((draft, index) => "Draft " + String(index + 1) + ":\n" + draft.text).join("\n\n");
    verdict = await api.agent("You are a strict critic. Review the drafts for the task and return the single best, corrected answer.\n\nTask:\n" + prompt + "\n\n" + joined, options);
  });
  return { variants, drafts: drafts.map(summarize), verdict: verdict === undefined ? undefined : summarize(verdict) };
};

/** Mapa wbudowanych skryptów rejestrowana przez integrator w narzędziu Workflow. */
function builtinWorkflowScripts(): Record<string, BuiltinWorkflowScript> {
  return { fanout, pipeline, critique };
}

export { builtinWorkflowScripts, clampVariants, optSchema, requireStringList, summarize };
export type { AgentSummary, BuiltinWorkflowScript };
