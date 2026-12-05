// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/plan/plan-tools.ts
// Responsibility:   Moduł plan-tools.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: tools/plan/plan-tools — narzędzia EnterPlanMode i ExitPlanMode.
 *
 * Odpowiedzialność: moduł definiuje narzędzia wejścia w tryb planowania (poza planem dozwolony jest
 * wyłącznie odczyt) oraz wyjścia z niego z listą poleceń dozwolonych zawczasu. Narzędzia walidują
 * wejście i zlecają zmianę trybu portowi sterownika planu, który wstrzykuje integrator na podstawie
 * modułu planu.
 *
 * Zależności: moduł korzysta z typów narzędzi Code CLI.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { keyValue, panel, viewModel } from "../../view/index.ts";
import type { KeyValueEntry, ViewNode } from "../../view/index.ts";
import { ToolError } from "../tool.ts";
import type { JsonSchemaObject, ToolContext, ToolDefinition, ToolResult } from "../tool.ts";

/**
 * To nazwa narzędzia wejścia w tryb planowania.
 */
const ENTER_PLAN_MODE = "EnterPlanMode";
/**
 * To nazwa narzędzia wyjścia z trybu planowania.
 */
const EXIT_PLAN_MODE = "ExitPlanMode";

/** Polecenie zawczasu dozwolone po wyjściu z planu; referencja ogranicza narzędzie do Bash. */
interface AllowedPrompt {
  readonly tool: "Bash";
  readonly prompt: string;
}

/** To wynik zmiany trybu planu: powodzenie, nowy tryb i komunikat. */
interface PlanTransition {
  readonly ok: boolean;
  readonly mode?: string;
  readonly message: string;
}

/** To port sterownika planu: wejście i wyjście z trybu planowania. */
interface PlanController {
  enterPlanMode(context: ToolContext): Promise<PlanTransition>;
  exitPlanMode(allowedPrompts: readonly AllowedPrompt[], context: ToolContext): Promise<PlanTransition>;
}

/** Zależności narzędzi; `controller` wstrzykuje integrator (spięcie z modułem planu). */
interface PlanToolsDeps {
  controller?: PlanController;
}

/** To największa liczba poleceń dozwolonych zawczasu. */
const MAX_ALLOWED_PROMPTS = 50;

/**
 * To opis narzędzia wejścia w tryb planowania przekazywany modelowi.
 */
const ENTER_DESCRIPTION = `Wchodzi w tryb planowania: poza plikiem planu dozwolony jest tylko odczyt, dopóki plan nie zostanie zatwierdzony.

# Instrukcje
- Narzędzie nie przyjmuje argumentów; samo przełącza sesję w tryb planowania.
- W trybie planowania przygotuj plan, a następnie wyjdź z niego narzędziem ExitPlanMode.

NIE należy używać, gdy zadanie jest proste i nie wymaga planu; wtedy pracuj od razu.

Przykład: wywołanie bez argumentów.`;

/**
 * To opis narzędzia wyjścia z trybu planowania przekazywany modelowi.
 */
const EXIT_DESCRIPTION = `Wychodzi z trybu planowania i przedkłada plan do zatwierdzenia; może wskazać polecenia dozwolone zawczasu.

# Instrukcje
- allowedPrompts to lista poleceń (wyłącznie narzędzia Bash), które mają być dozwolone po wyjściu z planu bez ponownego pytania.
- Każdy wpis ma pole tool równe „Bash” oraz prompt z treścią polecenia.
- Bez allowedPrompts narzędzie tylko kończy tryb planowania i przekazuje plan do decyzji operatora.

NIE należy wychodzić z planu, zanim plan jest kompletny.

Przykład: allowedPrompts [{ tool „Bash”, prompt „bun run typecheck” }].`;

/** To schemat wejścia EnterPlanMode: bez pól. */
const ENTER_SCHEMA: JsonSchemaObject = { type: "object", properties: {}, additionalProperties: false };

/** To schemat wejścia ExitPlanMode. */
const EXIT_SCHEMA: JsonSchemaObject = {
  type: "object",
  properties: {
    allowedPrompts: {
      type: "array",
      description: "Polecenia Bash dozwolone zawczasu po wyjściu z planu. Domyślnie brak.",
      items: {
        type: "object",
        properties: {
          tool: { type: "string", enum: ["Bash"], description: "Narzędzie polecenia; dozwolone jest tylko Bash." },
          prompt: { type: "string", description: "Treść polecenia Bash dozwolonego zawczasu." },
        },
        required: ["tool", "prompt"],
        additionalProperties: false,
      },
    },
  },
  additionalProperties: false,
};

/** To przycięty napis albo pusty napis dla braku wartości. */
function textOf(value: unknown): string {
  return value === undefined || value === null ? "" : String(value).trim();
}

/** Przepisuje listę poleceń dozwolonych zawczasu z kontrolą narzędzia i liczby wpisów. */
function parseAllowedPrompts(input: Record<string, unknown>): AllowedPrompt[] {
  const raw = input["allowedPrompts"];
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new ToolError("invalid_argument", "allowedPrompts must be an array.");
  if (raw.length > MAX_ALLOWED_PROMPTS) throw new ToolError("invalid_argument", "allowedPrompts may have up to " + MAX_ALLOWED_PROMPTS + " entries.");
  return raw.map((entry, index) => {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry))
      throw new ToolError("invalid_argument", "allowedPrompts[" + index + "] must be an object.");
    const value = entry as Record<string, unknown>;
    if (value["tool"] !== "Bash") throw new ToolError("invalid_argument", "allowedPrompts[" + index + "].tool must be \"Bash\".");
    const prompt = textOf(value["prompt"]);
    if (prompt === "") throw new ToolError("invalid_argument", "allowedPrompts[" + index + "].prompt is required.");
    return { tool: "Bash", prompt };
  });
}

/** Buduje widok wyniku zmiany trybu. */
function transitionView(title: string, transition: PlanTransition, extra: KeyValueEntry[]): ViewNode {
  const entries: KeyValueEntry[] = [{ key: "mode", value: transition.mode ?? "" }, { key: "message", value: transition.message }, ...extra];
  return { ...panel(title), children: [keyValue(entries)] };
}

/** Zgłasza błąd braku sterownika planu. */
function requireController(deps: PlanToolsDeps): PlanController {
  if (deps.controller === undefined) throw new ToolError("unavailable", "Plan mode is not available in this session.");
  return deps.controller;
}

/** Zwraca wynik narzędzia albo błąd, gdy zmiana trybu się nie powiodła. */
function transitionResult(name: string, transition: PlanTransition, extra: KeyValueEntry[]): ToolResult {
  if (!transition.ok) throw new ToolError("invalid_state", transition.message);
  const data = { mode: transition.mode ?? null, message: transition.message };
  return { view: viewModel(transitionView(name, transition, extra)), data, text: name + ": " + transition.message };
}

/** Tworzy definicję narzędzia EnterPlanMode. */
function createEnterPlanModeTool(deps: PlanToolsDeps = {}): ToolDefinition {
  return {
    name: ENTER_PLAN_MODE,
    title: "Wejście w tryb planowania",
    description: ENTER_DESCRIPTION,
    inputSchema: ENTER_SCHEMA,
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async run(_input, context): Promise<ToolResult> {
      const controller = requireController(deps);
      const transition = await controller.enterPlanMode(context);
      return transitionResult(ENTER_PLAN_MODE, transition, []);
    },
  };
}

/** Tworzy definicję narzędzia ExitPlanMode. */
function createExitPlanModeTool(deps: PlanToolsDeps = {}): ToolDefinition {
  return {
    name: EXIT_PLAN_MODE,
    title: "Wyjście z trybu planowania",
    description: EXIT_DESCRIPTION,
    inputSchema: EXIT_SCHEMA,
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async run(input, context): Promise<ToolResult> {
      const allowedPrompts = parseAllowedPrompts(input);
      const controller = requireController(deps);
      const transition = await controller.exitPlanMode(allowedPrompts, context);
      return transitionResult(EXIT_PLAN_MODE, transition, [{ key: "allowedPrompts", value: String(allowedPrompts.length) }]);
    },
  };
}

/**
 * To domyślny zestaw narzędzi trybu planowania.
 */
const PLAN_TOOLS: readonly ToolDefinition[] = [createEnterPlanModeTool(), createExitPlanModeTool()];

export { ENTER_PLAN_MODE, EXIT_PLAN_MODE, ENTER_DESCRIPTION, EXIT_DESCRIPTION, ENTER_SCHEMA, EXIT_SCHEMA, createEnterPlanModeTool, createExitPlanModeTool, parseAllowedPrompts, PLAN_TOOLS };
export type { AllowedPrompt, PlanTransition, PlanController, PlanToolsDeps };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
