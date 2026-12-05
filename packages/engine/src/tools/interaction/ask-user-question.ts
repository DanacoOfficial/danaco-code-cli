// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/interaction/ask-user-question.ts
// Responsibility:   Moduł ask-user-question.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: tools/interaction/ask-user-question — narzędzie AskUserQuestion.
 *
 * Odpowiedzialność: moduł definiuje narzędzie AskUserQuestion, które zadaje użytkownikowi pytania z
 * wariantami odpowiedzi (jednokrotnego lub wielokrotnego wyboru, z podglądem). Narzędzie
 * przygotowuje i waliduje pytania, a zebranie odpowiedzi realizuje port wstrzykiwany przez
 * integratora; bez portu narzędzie zwraca błąd braku interakcji.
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
 * To nazwa narzędzia zadającego użytkownikowi pytania z wariantami odpowiedzi.
 */
const ASK_USER_QUESTION = "AskUserQuestion";

/** To wariant odpowiedzi: etykieta, opcjonalny opis i podgląd skutku wyboru. */
interface AskOption {
  readonly label: string;
  readonly description?: string;
  readonly preview?: string;
}

/** To pojedyncze pytanie: treść, nagłówek kolumny, warianty i tryb wielokrotnego wyboru. */
interface AskQuestion {
  readonly question: string;
  readonly header: string;
  readonly options: readonly AskOption[];
  readonly multiSelect: boolean;
}

/** To odpowiedź na jedno pytanie: nagłówek i wybrane etykiety. */
interface AskAnswer {
  readonly header: string;
  readonly selected: readonly string[];
}

/** To wynik zebrania odpowiedzi od użytkownika. */
interface AskReply {
  readonly answers: readonly AskAnswer[];
  readonly response?: string;
}

/** Port interakcji: zadaje pytania i zwraca odpowiedzi. Brak portu oznacza brak interakcji. */
type AskHandler = (questions: readonly AskQuestion[], context: ToolContext) => Promise<AskReply>;

/** Zależności narzędzia; `ask` wstrzykuje integrator (interfejs hosta). */
interface AskUserQuestionDeps {
  ask?: AskHandler;
}

/** To ograniczenia zgodne z referencją: liczba pytań i wariantów oraz długości pól. */
const MAX_QUESTIONS = 4;
const MAX_OPTIONS = 12;
const HEADER_MAX = 60;

/**
 * To opis narzędzia AskUserQuestion przekazywany modelowi.
 */
const ASK_USER_QUESTION_DESCRIPTION = `Zadaje użytkownikowi pytania z gotowymi wariantami odpowiedzi i zwraca jego wybór.

# Instrukcje
- questions to od 1 do ${MAX_QUESTIONS} pytań; każde ma question (treść), header (krótki nagłówek kolumny do ${HEADER_MAX} znaków), options (1–${MAX_OPTIONS} wariantów) i multiSelect.
- Wariant ma label (etykieta), a opcjonalnie description (wyjaśnienie) i preview (podgląd skutku wyboru).
- multiSelect=true pozwala wybrać kilka wariantów naraz; false ogranicza do jednego.
- Narzędzie służy do rozstrzygnięcia decyzji, gdy brakuje danych; nie należy nim zastępować pracy, którą można wykonać samodzielnie.

NIE należy używać do pytań bez wariantów ani do potwierdzeń, które wynikają z bramki uprawnień.

Przykład: questions [{ question „Który wariant wdrożyć?”, header „Wariant”, options [{ label „A” }, { label „B” }], multiSelect false }].`;

/** To schemat wariantu odpowiedzi. */
const OPTION_SCHEMA: JsonSchemaObject = {
  type: "object",
  properties: {
    label: { type: "string", description: "Etykieta wariantu pokazywana użytkownikowi." },
    description: { type: "string", description: "Wyjaśnienie wariantu. Domyślnie brak." },
    preview: { type: "string", description: "Podgląd skutku wyboru wariantu. Domyślnie brak." },
  },
  required: ["label"],
  additionalProperties: false,
};

/** To schemat pojedynczego pytania. */
const QUESTION_SCHEMA: JsonSchemaObject = {
  type: "object",
  properties: {
    question: { type: "string", description: "Treść pytania." },
    header: { type: "string", maxLength: HEADER_MAX, description: "Krótki nagłówek kolumny (do " + HEADER_MAX + " znaków)." },
    options: { type: "array", items: OPTION_SCHEMA, description: "Warianty odpowiedzi (1–" + MAX_OPTIONS + ")." },
    multiSelect: { type: "boolean", description: "Czy dozwolony jest wybór wielu wariantów." },
  },
  required: ["question", "header", "options", "multiSelect"],
  additionalProperties: false,
};

/** To schemat wejścia narzędzia. */
const ASK_USER_QUESTION_SCHEMA: JsonSchemaObject = {
  type: "object",
  properties: {
    questions: { type: "array", items: QUESTION_SCHEMA, description: "Pytania do zadania użytkownikowi (1–" + MAX_QUESTIONS + ")." },
    metadata: { type: "object", additionalProperties: true, description: "Dane dodatkowe (np. source). Domyślnie brak." },
  },
  required: ["questions"],
  additionalProperties: false,
};

/** To przycięty napis albo pusty napis dla braku wartości. */
function textOf(value: unknown): string {
  return value === undefined || value === null ? "" : String(value).trim();
}

/** Przepisuje wariant odpowiedzi; pola opcjonalne dołączane tylko, gdy obecne. */
function parseOption(raw: unknown, qIndex: number, oIndex: number): AskOption {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    throw new ToolError("invalid_argument", "questions[" + qIndex + "].options[" + oIndex + "] must be an object.");
  const value = raw as Record<string, unknown>;
  const label = textOf(value["label"]);
  if (label === "") throw new ToolError("invalid_argument", "questions[" + qIndex + "].options[" + oIndex + "].label is required.");
  const description = textOf(value["description"]);
  const preview = textOf(value["preview"]);
  return { label, ...(description !== "" ? { description } : {}), ...(preview !== "" ? { preview } : {}) };
}

/** Przepisuje jedno pytanie, sprawdzając nagłówek, treść i warianty. */
function parseQuestion(raw: unknown, index: number): AskQuestion {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    throw new ToolError("invalid_argument", "questions[" + index + "] must be an object.");
  const value = raw as Record<string, unknown>;
  const question = textOf(value["question"]);
  const header = textOf(value["header"]);
  if (question === "") throw new ToolError("invalid_argument", "questions[" + index + "].question is required.");
  if (header === "") throw new ToolError("invalid_argument", "questions[" + index + "].header is required.");
  if (header.length > HEADER_MAX) throw new ToolError("invalid_argument", "questions[" + index + "].header may have up to " + HEADER_MAX + " characters.");
  if (typeof value["multiSelect"] !== "boolean") throw new ToolError("invalid_argument", "questions[" + index + "].multiSelect must be a boolean.");
  const rawOptions = value["options"];
  if (!Array.isArray(rawOptions) || rawOptions.length === 0) throw new ToolError("invalid_argument", "questions[" + index + "].options must have at least one option.");
  if (rawOptions.length > MAX_OPTIONS) throw new ToolError("invalid_argument", "questions[" + index + "].options may have up to " + MAX_OPTIONS + " options.");
  return { question, header, multiSelect: value["multiSelect"], options: rawOptions.map((option, oIndex) => parseOption(option, index, oIndex)) };
}

/** Składa listę pytań z wejścia z kontrolą liczby pytań. */
function parseQuestions(input: Record<string, unknown>): AskQuestion[] {
  const raw = input["questions"];
  if (!Array.isArray(raw) || raw.length === 0) throw new ToolError("invalid_argument", "questions must have at least one question.");
  if (raw.length > MAX_QUESTIONS) throw new ToolError("invalid_argument", "questions may have up to " + MAX_QUESTIONS + " questions.");
  return raw.map((question, index) => parseQuestion(question, index));
}

/** Buduje widok z wybranymi odpowiedziami per nagłówek. */
function answersView(reply: AskReply): ViewNode {
  const entries: KeyValueEntry[] = reply.answers.map((answer) => ({ key: answer.header, value: answer.selected.join(", ") }));
  const node: ViewNode = { ...panel(ASK_USER_QUESTION), children: [keyValue(entries)] };
  return node;
}

/** To tekst zapasowy dla modelu: nagłówek i wybrane etykiety. */
function answersText(reply: AskReply): string {
  const lines = reply.answers.map((answer) => answer.header + ": " + answer.selected.join(", "));
  return (reply.response !== undefined && reply.response !== "" ? reply.response + "\n" : "") + lines.join("\n");
}

/**
 * Tworzy definicję narzędzia AskUserQuestion. Narzędzie jest odczytowe; kontrola uprawnień rozstrzyga
 * je przed wywołaniem. Bez portu `ask` zwraca błąd o braku interakcji.
 */
function createAskUserQuestionTool(deps: AskUserQuestionDeps = {}): ToolDefinition {
  return {
    name: ASK_USER_QUESTION,
    title: "Pytanie do użytkownika",
    description: ASK_USER_QUESTION_DESCRIPTION,
    inputSchema: ASK_USER_QUESTION_SCHEMA,
    sideEffects: "read",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async run(input, context): Promise<ToolResult> {
      const questions = parseQuestions(input);
      if (deps.ask === undefined)
        throw new ToolError("unavailable", "Interactive questions are not available in this session.", "Decide without asking or obtain the answer another way.");
      const reply = await deps.ask(questions, context);
      const data = { answers: reply.answers, ...(reply.response !== undefined ? { response: reply.response } : {}) };
      return { view: viewModel(answersView(reply)), data, text: answersText(reply) };
    },
  };
}

/**
 * To domyślny zestaw narzędzi interakcji z użytkownikiem.
 */
const INTERACTION_TOOLS: readonly ToolDefinition[] = [createAskUserQuestionTool()];

export { ASK_USER_QUESTION, ASK_USER_QUESTION_DESCRIPTION, ASK_USER_QUESTION_SCHEMA, createAskUserQuestionTool, parseQuestions, INTERACTION_TOOLS };
export type { AskOption, AskQuestion, AskAnswer, AskReply, AskHandler, AskUserQuestionDeps };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
