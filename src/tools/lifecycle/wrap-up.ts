// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
//
// Moduł: lifecycle/wrap-up
// Odpowiedzialność: Moduł definiuje narzędzie WrapUp, za pomocą którego agent domyka pracę
//   i przedstawia podsumowanie obejmujące wykonane czynności, pozostałe zadania i wytworzone artefakty.
// Zależności: moduł lifecycle/common, moduł view oraz kontrakt narzędzia (moduł tool).
// Autor: Danaco Official — Danaco Agent
// Wersja: 1.0.0
// Licencja: Własnościowa, Danaco Official.

import { viewModel } from "../../view/index.ts";
import type { JsonSchemaObject, JsonSchemaProperty, ToolDefinition, ToolResult } from "../tool.ts";
import { bulletList, entriesView, MAX_TEXT_LIMIT, requiredText, resolveTextLimit, textList } from "./common.ts";

/** Nazwa narzędzia w układzie PascalCase. */
const WRAP_UP = "WrapUp";

/** Podsumowanie zakończonej pracy. */
interface WrapUpReport {
  readonly summary: string;
  readonly completed: readonly string[];
  readonly remaining: readonly string[];
  readonly artifacts: readonly string[];
}

/** Port hosta odbierający podsumowanie; domyślnie nie wykonuje żadnych czynności. */
type WrapUpSink = (report: WrapUpReport) => void;

/** Zależności narzędzia WrapUp wstrzykiwane przez integratora. */
interface WrapUpDeps {
  /** Port odbierający podsumowanie w celu zaprezentowania go operatorowi. */
  sink?: WrapUpSink;
}

/** Opis narzędzia przekazywany modelowi. */
const WRAP_UP_DESCRIPTION = `Domyka wykonaną pracę i przedstawia jej podsumowanie.

# Instrukcje
- summary to zwięzłe podsumowanie rezultatu pracy.
- completed wymienia czynności wykonane; remaining wymienia zadania niezrealizowane; artifacts wymienia wytworzone lub zmienione zasoby.
- Wszystkie listy są opcjonalne; pominięta lista oznacza brak pozycji.
- Narzędzie nie zmienia plików ani stanu sesji i nie kończy rozmowy; do jej zakończenia służy EndConversation.

Przykład: summary „Wdrożono walidację wejścia”, completed [„dodano schemat”, „dodano testy”], remaining [], artifacts [„moduł walidacji”].`;

/** Wspólny fragment schematu pól będących listami tekstów; liczbę pozycji ogranicza walidacja w czasie wykonania. */
const LIST_SCHEMA: JsonSchemaProperty = { type: "array", items: { type: "string", maxLength: MAX_TEXT_LIMIT } };

/** Schemat wejścia narzędzia WrapUp. */
const WRAP_UP_SCHEMA: JsonSchemaObject = {
  type: "object",
  properties: {
    summary: { type: "string", minLength: 1, maxLength: MAX_TEXT_LIMIT, description: "Zwięzłe podsumowanie rezultatu pracy." },
    completed: { ...LIST_SCHEMA, description: "Wykonane czynności. Domyślnie brak." },
    remaining: { ...LIST_SCHEMA, description: "Zadania niezrealizowane. Domyślnie brak." },
    artifacts: { ...LIST_SCHEMA, description: "Wytworzone lub zmienione zasoby. Domyślnie brak." },
  },
  required: ["summary"],
  additionalProperties: false,
};

/**
 * Składa podsumowanie ze zwalidowanego wejścia.
 *
 * @param input Wejście narzędzia po walidacji schematu.
 * @param limit Maksymalna długość pojedynczego pola tekstowego.
 * @returns Podsumowanie z przyciętymi polami.
 * @throws ToolError z kodem invalid_argument, gdy pole narusza ograniczenia długości lub typu.
 */
function parseReport(input: Record<string, unknown>, limit: number): WrapUpReport {
  return {
    summary: requiredText(input, "summary", limit),
    completed: textList(input, "completed", limit),
    remaining: textList(input, "remaining", limit),
    artifacts: textList(input, "artifacts", limit),
  };
}

/**
 * Tworzy definicję narzędzia WrapUp. Narzędzie ma charakter odczytowy: przekazuje podsumowanie
 * do portu hosta i zwraca widok oraz dane z oznaczeniem statusu „wrapped_up”.
 *
 * @param deps Zależności narzędzia; brak portu oznacza, że podsumowanie jest wyłącznie zwracane w wyniku.
 * @returns Definicja narzędzia gotowa do rejestracji.
 */
function createWrapUpTool(deps: WrapUpDeps = {}): ToolDefinition {
  return {
    name: WRAP_UP,
    title: "Podsumowanie pracy",
    description: WRAP_UP_DESCRIPTION,
    inputSchema: WRAP_UP_SCHEMA,
    sideEffects: "read",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async run(input, context): Promise<ToolResult> {
      const report = parseReport(input, resolveTextLimit(context.env));
      deps.sink?.(report);
      const view = viewModel(
        entriesView(WRAP_UP, [
          { key: "Podsumowanie", value: report.summary },
          { key: "Wykonano", value: bulletList(report.completed) },
          { key: "Pozostało", value: bulletList(report.remaining) },
          { key: "Artefakty", value: bulletList(report.artifacts) },
        ]),
      );
      const data = { status: "wrapped_up", summary: report.summary, completed: report.completed, remaining: report.remaining, artifacts: report.artifacts };
      return { view, data, text: "WrapUp: " + report.summary };
    },
  };
}

export { WRAP_UP, WRAP_UP_DESCRIPTION, WRAP_UP_SCHEMA, createWrapUpTool, parseReport };
export type { WrapUpDeps, WrapUpReport, WrapUpSink };

// Copyright (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; kopiowanie, modyfikowanie i redystrybucja wymagają pisemnej zgody Danaco Official.
// Wsparcie: support@danaco-group.pl
// Koniec pliku: lifecycle/wrap-up
