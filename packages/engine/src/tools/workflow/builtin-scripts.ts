// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/workflow/builtin-scripts.ts
// Responsibility:   Moduł builtin-scripts.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: tools/workflow/builtin-scripts — wbudowane skrypty workflow.
 *
 * Odpowiedzialność: moduł udostępnia wbudowane skrypty workflow dostępne od razu przez narzędzie
 * Workflow, bez ładowania z dysku: wywołanie równoległe wielu agentów, potok sekwencyjny oraz
 * wzorzec trzech wariantów z krytyką.
 *
 * Zależności: moduł korzysta z typów współdzielonych sektora agentów oraz z modułów skryptu
 * workflow.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import type { AgentCompletion, OutputSchema, WorkflowAgentOptions, WorkflowScriptApi } from "../../agents/shared-types.ts";

/** Skrypt workflow w kształcie oczekiwanym przez narzędzie: API skryptu plus parametry wywołania. */
type BuiltinWorkflowScript = (api: WorkflowScriptApi, params: Record<string, unknown>) => Promise<unknown>;

/**
 * Streszczenie wyniku agenta: status, tekst oraz opcjonalny wynik uporządkowany.
 */
interface AgentSummary {
  status: AgentCompletion["status"];
  text: string;
  structured?: unknown;
}

/**
 * Wymaga niepustej listy niepustych napisów.
 *
 * @param value Sprawdzana wartość.
 * @param name Nazwa pola używana w komunikacie błędu.
 * @returns Lista napisów z usuniętymi białymi znakami brzegowymi.
 * @throws Error, gdy wartość nie jest niepustą listą niepustych napisów.
 */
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

/**
 * Odczytuje opcjonalny schemat wyniku z parametru skryptu. Obiekt z polem `schema` jest traktowany
 * jako schemat wraz z flagą ścisłości, a każdy inny obiekt jako schemat nieścisły.
 *
 * @param value Wartość parametru.
 * @returns Schemat wyniku albo undefined, gdy wartość nie jest obiektem.
 */
function optSchema(value: unknown): OutputSchema | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const source = value as Record<string, unknown>;
  const inner = source["schema"];
  if (typeof inner === "object" && inner !== null && !Array.isArray(inner))
    return { schema: inner as Record<string, unknown>, strict: source["strict"] === true };
  return { schema: source, strict: false };
}

/**
 * Ogranicza liczbę wariantów do przedziału od 2 do 6; wartość nieliczbowa daje 3.
 *
 * @param value Wartość parametru.
 * @returns Liczba wariantów w dozwolonym przedziale.
 */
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

/**
 * Sprowadza zakończenie pracy agenta do streszczenia.
 *
 * @param completion Zakończenie pracy agenta.
 * @returns Streszczenie ze statusem, tekstem i wynikiem uporządkowanym, o ile istnieje.
 */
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
