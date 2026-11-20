// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
//
// Moduł: lifecycle/propose-goal
// Odpowiedzialność: Moduł definiuje narzędzie ProposeGoal, za pomocą którego agent przedstawia
//   cel sesji do zatwierdzenia przez operatora, wraz z uzasadnieniem i kryteriami powodzenia.
// Zależności: moduł lifecycle/common, moduł view oraz kontrakt narzędzia (moduł tool).
// Autor: Danaco Official — Danaco Agent
// Wersja: 1.0.0
// Licencja: Własnościowa, Danaco Official.

import { viewModel } from "../../view/index.ts";
import type { JsonSchemaObject, ToolDefinition, ToolResult } from "../tool.ts";
import { bulletList, entriesView, MAX_LIST_ITEMS, MAX_TEXT_LIMIT, optionalText, requiredText, resolveTextLimit, textList } from "./common.ts";

/** Nazwa narzędzia w układzie PascalCase. */
const PROPOSE_GOAL = "ProposeGoal";

/** Propozycja celu sesji przekazywana do zatwierdzenia. */
interface GoalProposal {
  readonly goal: string;
  readonly rationale?: string;
  readonly successCriteria: readonly string[];
}

/** Port hosta odbierający propozycję celu; domyślnie nie wykonuje żadnych czynności. */
type GoalSink = (proposal: GoalProposal) => void;

/** Zależności narzędzia ProposeGoal wstrzykiwane przez integratora. */
interface ProposeGoalDeps {
  /** Port odbierający propozycję celu w celu jej zaprezentowania operatorowi. */
  sink?: GoalSink;
}

/** Opis narzędzia przekazywany modelowi. */
const PROPOSE_GOAL_DESCRIPTION = `Przedstawia operatorowi proponowany cel sesji do zatwierdzenia.

# Instrukcje
- goal to jedno zdanie opisujące rezultat, który ma zostać osiągnięty w sesji.
- rationale zawiera uzasadnienie propozycji; pole jest opcjonalne.
- success_criteria to lista sprawdzalnych warunków uznania celu za osiągnięty; pole jest opcjonalne.
- Narzędzie nie zmienia plików ani stanu sesji; wynik wymaga rozstrzygnięcia przez operatora.

Przykład: goal „Dodać walidację wejścia do modułu konfiguracji”, success_criteria [„testy modułu przechodzą”, „polecenie typecheck kończy się kodem 0”].`;

/** Schemat wejścia narzędzia ProposeGoal. */
const PROPOSE_GOAL_SCHEMA: JsonSchemaObject = {
  type: "object",
  properties: {
    goal: { type: "string", minLength: 1, maxLength: MAX_TEXT_LIMIT, description: "Proponowany cel sesji sformułowany jako rezultat do osiągnięcia." },
    rationale: { type: "string", maxLength: MAX_TEXT_LIMIT, description: "Uzasadnienie propozycji. Domyślnie brak." },
    success_criteria: {
      type: "array",
      items: { type: "string", maxLength: MAX_TEXT_LIMIT },
      description: "Sprawdzalne warunki uznania celu za osiągnięty (najwyżej " + MAX_LIST_ITEMS + " pozycji). Domyślnie brak.",
    },
  },
  required: ["goal"],
  additionalProperties: false,
};

/**
 * Składa propozycję celu ze zwalidowanego wejścia.
 *
 * @param input Wejście narzędzia po walidacji schematu.
 * @param limit Maksymalna długość pojedynczego pola tekstowego.
 * @returns Propozycja celu z przyciętymi polami.
 * @throws ToolError z kodem invalid_argument, gdy pole narusza ograniczenia długości lub typu.
 */
function parseProposal(input: Record<string, unknown>, limit: number): GoalProposal {
  const goal = requiredText(input, "goal", limit);
  const rationale = optionalText(input, "rationale", limit);
  const successCriteria = textList(input, "success_criteria", limit);
  return { goal, ...(rationale !== undefined ? { rationale } : {}), successCriteria };
}

/**
 * Tworzy definicję narzędzia ProposeGoal. Narzędzie ma charakter odczytowy: przekazuje propozycję
 * do portu hosta i zwraca widok oraz dane z oznaczeniem statusu „proposed”.
 *
 * @param deps Zależności narzędzia; brak portu oznacza, że propozycja jest wyłącznie zwracana w wyniku.
 * @returns Definicja narzędzia gotowa do rejestracji.
 */
function createProposeGoalTool(deps: ProposeGoalDeps = {}): ToolDefinition {
  return {
    name: PROPOSE_GOAL,
    title: "Propozycja celu sesji",
    description: PROPOSE_GOAL_DESCRIPTION,
    inputSchema: PROPOSE_GOAL_SCHEMA,
    sideEffects: "read",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async run(input, context): Promise<ToolResult> {
      const proposal = parseProposal(input, resolveTextLimit(context.env));
      deps.sink?.(proposal);
      const criteria = bulletList(proposal.successCriteria);
      const view = viewModel(
        entriesView(PROPOSE_GOAL, [
          { key: "Cel", value: proposal.goal },
          { key: "Uzasadnienie", value: proposal.rationale ?? "" },
          { key: "Kryteria powodzenia", value: criteria },
        ]),
      );
      const data = { status: "proposed", goal: proposal.goal, rationale: proposal.rationale ?? null, success_criteria: proposal.successCriteria };
      return { view, data, text: "ProposeGoal: goal proposed for approval: " + proposal.goal };
    },
  };
}

export { PROPOSE_GOAL, PROPOSE_GOAL_DESCRIPTION, PROPOSE_GOAL_SCHEMA, createProposeGoalTool, parseProposal };
export type { GoalProposal, GoalSink, ProposeGoalDeps };

// Copyright (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; kopiowanie, modyfikowanie i redystrybucja wymagają pisemnej zgody Danaco Official.
// Wsparcie: support@danaco-group.pl
// Koniec pliku: lifecycle/propose-goal
