// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/plan/ultraplan.ts
// Responsibility:   moduł rozkłada cel na określoną liczbę równoległych kontekstów planujących, a następnie scala ich wyniki w jeden spójny plan. Uruchomienie kontekstów oraz scalenie odbywa się za pośrednictwem portu WorkflowScriptApi sektora workflow; tryb teleport oznacza plan przystosowany do przenoszenia między wykonaniem zdalnym a lokalnym.
// Dependencies:     moduł korzysta z konstruktorów wyniku err i ok oraz typu Result modułu shared, z klasy błędu PlanError i typu BranchOutcome modułu multi-agent, a także z typów współdzielonych sektora agentów opisujących gałąź planu, żądanie ultraplanu oraz port WorkflowScriptApi.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { err, ok } from "@danaco-code-cli/shared/index.ts";
import type { Result } from "@danaco-code-cli/shared/index.ts";
import { PlanError } from "./multi-agent.ts";
import type { BranchOutcome } from "./multi-agent.ts";
import type { PlanBranch, UltraplanRequest, WorkflowScriptApi } from "../agents/shared-types.ts";

/** Domyślna liczba równoległych kontekstów planujących, gdy żądanie nie wskazuje innej wartości. */
const DEFAULT_ULTRAPLAN_CONTEXTS = 3;

/** To górna granica liczby równoległych kontekstów planujących. */
const ULTRAPLAN_MAX_CONTEXTS = 8;

/** To limit tur całego układu ultraplanu. */
const ULTRAPLAN_MAX_TURNS = 16;

/** To domyślny limit tur pojedynczego kontekstu planującego. */
const DEFAULT_CONTEXT_TURNS = 5;

/** To układ ultraplanu: cel, konteksty planujące, oznaczenie trybu teleport oraz limit tur. */
interface UltraplanLayout {
  goal: string;
  contexts: PlanBranch[];
  teleport: boolean;
  maxTurns: number;
}

/** To wynik ultraplanu: cel, oznaczenie trybu teleport, wyniki kontekstów, plan scalony oraz limit tur. */
interface UltraplanResult {
  goal: string;
  teleport: boolean;
  contexts: BranchOutcome[];
  merged: string;
  maxTurns: number;
}

/**
 * Składa prompt kontekstu planującego: wskazuje numer oraz liczbę kontekstów, zaznacza, że kontekst ma
 * objąć niezależny wycinek celu, dołącza uwagę o trybie teleport, gdy jest aktywny, i dopisuje treść celu.
 *
 * @param index Indeks kontekstu liczony od zera.
 * @param total Łączna liczba kontekstów planujących.
 * @param teleport Oznaczenie trybu teleport.
 * @param goal Treść celu planu.
 * @returns Prompt kontekstu przekazywany agentowi planującemu.
 */
function contextPrompt(index: number, total: number, teleport: boolean, goal: string): string {
  const slice = "Plan aspect " + (index + 1) + " of " + total + " for the goal; take an independent slice and go deep.";
  const mode = teleport ? " Teleport mode: keep the plan portable between remote and local execution." : "";
  return slice + mode + "\n\nGoal: " + goal;
}

/**
 * Buduje układ ultraplanu: ogranicza liczbę kontekstów do przedziału od jedności do wartości
 * ULTRAPLAN_MAX_CONTEXTS oraz nadaje każdemu kontekstowi rolę i prompt.
 *
 * @param request Żądanie ultraplanu obejmujące cel, liczbę kontekstów równoległych oraz tryb teleport.
 * @returns Wynik zawierający zbudowany układ albo błąd, gdy cel jest pusty.
 * @throws PlanError przekazywany w wyniku błędu, gdy cel po usunięciu białych znaków jest pusty.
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

/**
 * Składa prompt scalenia z celu oraz wyników kontekstów, grupując każdy wynik pod nagłówkiem
 * odpowiadającym jego roli.
 *
 * @param goal Treść celu planu.
 * @param results Wyniki kontekstów planujących podlegające scaleniu.
 * @returns Prompt scalenia przekazywany agentowi łączącemu konteksty w jeden plan.
 */
function mergePrompt(goal: string, results: BranchOutcome[]): string {
  const sections = results.map((outcome) => "## " + outcome.role + "\n" + outcome.text);
  return "Merge these parallel planning contexts into one coherent plan for the goal.\n\nGoal: " + goal + "\n\n" + sections.join("\n\n");
}

/**
 * Wykonuje układ ultraplanu: równolegle uruchamia konteksty planujące, a następnie scala ich wyniki
 * jednym agentem. Status każdego kontekstu pochodzi z wyniku agenta.
 *
 * @param layout Układ ultraplanu przeznaczony do wykonania.
 * @param api Port WorkflowScriptApi udostępniający uruchamianie agentów oraz pracę równoległą.
 * @returns Obietnica rozwiązywana wynikiem ultraplanu wraz z wynikami kontekstów i planem scalonym.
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
