// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
//
// Moduł: lifecycle/end-conversation
// Odpowiedzialność: Moduł definiuje narzędzie EndConversation, za pomocą którego agent sygnalizuje
//   zakończenie rozmowy wraz z powodem zakończenia i opcjonalną wiadomością końcową.
// Zależności: moduł lifecycle/common, moduł view oraz kontrakt narzędzia (moduł tool).
// Autor: Danaco Official — Danaco Agent
// Wersja: 1.0.0
// Licencja: Własnościowa, Danaco Official.

import { viewModel } from "../../view/index.ts";
import { ToolError } from "../tool.ts";
import type { JsonSchemaObject, ToolDefinition, ToolResult } from "../tool.ts";
import { entriesView, MAX_TEXT_LIMIT, optionalText, resolveEndEnabled, resolveTextLimit } from "./common.ts";

/** Nazwa narzędzia w układzie PascalCase. */
const END_CONVERSATION = "EndConversation";

/** Powód zakończenia rozmowy. */
type EndReason = "completed" | "user_request" | "blocked" | "other";

/** Wszystkie dopuszczalne powody zakończenia rozmowy. */
const END_REASONS: readonly EndReason[] = ["completed", "user_request", "blocked", "other"];

/** Sygnał zakończenia rozmowy przekazywany hostowi. */
interface ConversationEnd {
  readonly reason: EndReason;
  readonly message?: string;
}

/** Port hosta odbierający sygnał zakończenia rozmowy; domyślnie nie wykonuje żadnych czynności. */
type EndSink = (end: ConversationEnd) => void;

/** Zależności narzędzia EndConversation wstrzykiwane przez integratora. */
interface EndConversationDeps {
  /** Port odbierający sygnał zakończenia rozmowy w celu domknięcia sesji po stronie hosta. */
  sink?: EndSink;
}

/** Opis narzędzia przekazywany modelowi. */
const END_CONVERSATION_DESCRIPTION = `Sygnalizuje zakończenie rozmowy.

# Instrukcje
- reason określa powód zakończenia: completed (praca zakończona), user_request (na prośbę operatora), blocked (dalsza praca niemożliwa) albo other.
- message zawiera wiadomość końcową; pole jest opcjonalne.
- Narzędzie należy wywołać po przedstawieniu podsumowania pracy; samo nie zmienia plików, a o zamknięciu sesji rozstrzyga host.

Przykład: reason „completed”, message „Zadanie zrealizowano w całości.”.`;

/** Schemat wejścia narzędzia EndConversation. */
const END_CONVERSATION_SCHEMA: JsonSchemaObject = {
  type: "object",
  properties: {
    reason: { type: "string", enum: [...END_REASONS], description: "Powód zakończenia rozmowy: completed, user_request, blocked albo other." },
    message: { type: "string", maxLength: MAX_TEXT_LIMIT, description: "Wiadomość końcowa. Domyślnie brak." },
  },
  required: ["reason"],
  additionalProperties: false,
};

/**
 * Składa sygnał zakończenia rozmowy ze zwalidowanego wejścia.
 *
 * @param input Wejście narzędzia po walidacji schematu.
 * @param limit Maksymalna długość wiadomości końcowej.
 * @returns Sygnał zakończenia z przyciętą wiadomością.
 * @throws ToolError z kodem invalid_argument, gdy powód jest nieznany albo wiadomość narusza ograniczenia.
 */
function parseEnd(input: Record<string, unknown>, limit: number): ConversationEnd {
  const reason = input["reason"];
  if (typeof reason !== "string" || !END_REASONS.includes(reason as EndReason))
    throw new ToolError("invalid_argument", "reason must be one of " + END_REASONS.join(", ") + ".");
  const message = optionalText(input, "message", limit);
  return { reason: reason as EndReason, ...(message !== undefined ? { message } : {}) };
}

/**
 * Tworzy definicję narzędzia EndConversation. Narzędzie ma charakter odczytowy: przekazuje sygnał
 * do portu hosta i zwraca widok oraz dane z oznaczeniem statusu „ended”.
 *
 * @param deps Zależności narzędzia; brak portu oznacza, że sygnał jest wyłącznie zwracany w wyniku.
 * @returns Definicja narzędzia gotowa do rejestracji.
 */
function createEndConversationTool(deps: EndConversationDeps = {}): ToolDefinition {
  return {
    name: END_CONVERSATION,
    title: "Zakończenie rozmowy",
    description: END_CONVERSATION_DESCRIPTION,
    inputSchema: END_CONVERSATION_SCHEMA,
    sideEffects: "read",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async run(input, context): Promise<ToolResult> {
      if (!resolveEndEnabled(context.env))
        throw new ToolError("disabled", "Ending the conversation is disabled.", "Set DANACO_LIFECYCLE_END_ENABLE to true to allow it.");
      const end = parseEnd(input, resolveTextLimit(context.env));
      deps.sink?.(end);
      const view = viewModel(
        entriesView(END_CONVERSATION, [
          { key: "Powód", value: end.reason },
          { key: "Wiadomość", value: end.message ?? "" },
        ]),
      );
      const data = { status: "ended", reason: end.reason, message: end.message ?? null };
      return { view, data, text: "EndConversation: conversation ended (" + end.reason + ")." };
    },
  };
}

export { END_CONVERSATION, END_CONVERSATION_DESCRIPTION, END_CONVERSATION_SCHEMA, END_REASONS, createEndConversationTool, parseEnd };
export type { ConversationEnd, EndConversationDeps, EndReason, EndSink };

// Copyright (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; kopiowanie, modyfikowanie i redystrybucja wymagają pisemnej zgody Danaco Official.
// Wsparcie: support@danaco-group.pl
// Koniec pliku: lifecycle/end-conversation
