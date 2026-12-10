// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/conversation/control.ts
// Responsibility:   Narzędzia sterowania rozmową: TodoWrite (lista zadań modelu), ProposeGoal (propozycja celu), WrapUp (podsumowanie) i EndConversation (zakończenie rozmowy).
// Dependencies:     moduły common, tool; biblioteka standardowa (node:fs, node:path).
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { ToolError } from "../tool.ts";
import type { ToolDefinition } from "../tool.ts";
import { appendRecord, areaDir, conversationResult, enumField, listField, nextId, readRecords, readState, textField, writeState } from "./common.ts";
import type { ConversationPorts, EndRequest, GoalProposal } from "./common.ts";

const TODO_WRITE = "TodoWrite";
const PROPOSE_GOAL = "ProposeGoal";
const WRAP_UP = "WrapUp";
const END_CONVERSATION = "EndConversation";

/** Stany pozycji listy zadań modelu. */
const TODO_STATUSES = ["pending", "in_progress", "completed"] as const;
type TodoStatus = (typeof TODO_STATUSES)[number];

/** Pozycja listy zadań modelu. */
interface TodoItem {
  content: string;
  status: TodoStatus;
  activeForm: string;
}

const TODO_MARK: Record<TodoStatus, string> = { pending: "[ ]", in_progress: "[>]", completed: "[x]" };
const MAX_TODOS = 100;

/** Powody zakończenia rozmowy. */
const END_REASONS = ["task_complete", "user_request", "abusive", "off_topic", "unrecoverable", "other"] as const;

function parseTodos(input: Record<string, unknown>): TodoItem[] {
  const raw = input["todos"];
  if (!Array.isArray(raw)) throw new ToolError("invalid_argument", "todos must be an array.");
  if (raw.length > MAX_TODOS) throw new ToolError("invalid_argument", "todos accepts at most " + String(MAX_TODOS) + " items.");
  const items = raw.map((entry, index): TodoItem => {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) throw new ToolError("invalid_argument", "todos[" + String(index) + "] must be an object.");
    const value = entry as Record<string, unknown>;
    const content = textField(value, "content", { required: true, max: 500 });
    const status = enumField(value, "status", TODO_STATUSES);
    const activeForm = textField(value, "activeForm", { max: 500 }) || content;
    return { content, status, activeForm };
  });
  const active = items.filter((item) => item.status === "in_progress").length;
  if (active > 1) throw new ToolError("invalid_argument", "Only one todo may be in_progress at a time; received " + String(active) + ".", "Mark finished items completed before starting the next one.");
  const seen = new Set<string>();
  for (const item of items) {
    if (seen.has(item.content)) throw new ToolError("invalid_argument", "Duplicate todo: " + item.content + ".");
    seen.add(item.content);
  }
  return items;
}

function todoLines(items: readonly TodoItem[]): string {
  return items.map((item) => TODO_MARK[item.status] + " " + (item.status === "in_progress" ? item.activeForm : item.content)).join("\n");
}

/** TodoWrite: zastępuje całą listę zadań modelu; lista jest trwała w katalogu sesji. */
function createTodoWriteTool(): ToolDefinition {
  return {
    name: TODO_WRITE,
    title: "Lista zadań modelu",
    description:
      "Zapisuje listę zadań bieżącej pracy modelu i pokazuje ją użytkownikowi; każde wywołanie zastępuje całą listę.\n\n" +
      "# Instrukcje\n" +
      "- todos to pełna lista pozycji {content, status, activeForm}; status: pending, in_progress, completed.\n" +
      "- Najwyżej jedna pozycja ma status in_progress; pozycję należy oznaczyć completed zaraz po jej wykonaniu.\n" +
      "- activeForm to opis czynności w toku (np. „Uruchamianie testów”); domyślnie równy content.\n" +
      "- Pusta lista todos czyści listę.\n\n" +
      "NIE należy używać do zadań jednokrokowych ani do tablicy zadań zespołu; tablicę wspólną prowadzą narzędzia Task*.\n\n" +
      "Przykład: todos [{ content „Dodać testy”, status „in_progress”, activeForm „Dodawanie testów” }].",
    inputSchema: {
      type: "object",
      properties: {
        todos: {
          type: "array",
          description: "Pełna lista pozycji (do " + String(MAX_TODOS) + ").",
          items: {
            type: "object",
            properties: {
              content: { type: "string", description: "Treść pozycji w trybie rozkazującym." },
              status: { type: "string", enum: [...TODO_STATUSES], description: "Stan pozycji." },
              activeForm: { type: "string", description: "Opis czynności w toku. Domyślnie równy content." },
            },
            required: ["content", "status"],
            additionalProperties: false,
          },
        },
      },
      required: ["todos"],
      additionalProperties: false,
    },
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async run(input, context) {
      const todos = parseTodos(input);
      const previous = readState<TodoItem[]>(context, "todos.json", []);
      writeState(context, "todos.json", todos);
      const done = todos.filter((item) => item.status === "completed").length;
      const summary = todos.length === 0 ? "Lista zadań wyczyszczona." : "Lista zadań: " + String(done) + "/" + String(todos.length) + " wykonanych.";
      const allDone = todos.length > 0 && done === todos.length;
      const text = summary + (allDone ? " Wszystkie pozycje wykonane." : "") + (todos.length > 0 ? "\n" + todoLines(todos) : "");
      return conversationResult(TODO_WRITE, [{ key: "wykonane", value: String(done) + "/" + String(todos.length) }], text, { oldTodos: previous, newTodos: todos }, todoLines(todos));
    },
  };
}

/** ProposeGoal: model proponuje cel sesji; Operator przyjmuje albo odrzuca, a przyjęty cel ustawia port `setGoal`. */
function createProposeGoalTool(ports: ConversationPorts): ToolDefinition {
  return {
    name: PROPOSE_GOAL,
    title: "Propozycja celu sesji",
    description:
      "Proponuje Operatorowi cel sesji z uzasadnieniem i kryteriami ukończenia; przyjęty cel działa jak polecenie /goal.\n\n" +
      "# Instrukcje\n" +
      "- goal to jedno zdanie celu; reason wyjaśnia, dlaczego cel jest potrzebny; criteria to sprawdzalne kryteria ukończenia.\n" +
      "- Wynik podaje decyzję: accepted, rejected albo pending (brak decyzji w tej sesji; Operator może ustawić cel poleceniem /goal).\n" +
      "- Po odrzuceniu nie należy ponawiać tej samej propozycji.\n\n" +
      "NIE należy używać do pytań o szczegóły zadania; do tego służy AskUserQuestion.\n\n" +
      "Przykład: goal „Doprowadzić testy pakietu sdk do przejścia”, criteria [„bun test packages/sdk kończy się kodem 0”].",
    inputSchema: {
      type: "object",
      properties: {
        goal: { type: "string", description: "Proponowany cel sesji (do 500 znaków)." },
        reason: { type: "string", description: "Uzasadnienie propozycji. Domyślnie brak." },
        criteria: { type: "array", items: { type: "string" }, description: "Sprawdzalne kryteria ukończenia (do 10). Domyślnie brak." },
      },
      required: ["goal"],
      additionalProperties: false,
    },
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async run(input, context) {
      const goal = textField(input, "goal", { required: true, max: 500 });
      const reason = textField(input, "reason", { max: 2000 });
      const criteria = listField(input, "criteria", { max: 10 });
      const rejected = readRecords<GoalProposal>(context, "goals.jsonl").filter((item) => item.status === "rejected" && item.goal === goal);
      if (rejected.length > 0) throw new ToolError("rejected_before", "This goal was already rejected in this session.", "Continue with the current goal or propose a different one.");
      const proposal: GoalProposal = { id: nextId(context, "goal"), goal, reason, criteria, status: "pending", at: context.clock.now() };
      if (ports.decideGoal !== undefined) {
        const accepted = await ports.decideGoal(proposal, context);
        proposal.status = accepted ? "accepted" : "rejected";
        if (accepted) await ports.setGoal?.(goal, context);
      }
      appendRecord(context, "goals.jsonl", proposal);
      if (proposal.status === "accepted") writeState(context, "goal.json", { goal, criteria, setAt: proposal.at, proposal: proposal.id });
      const text =
        proposal.status === "accepted"
          ? "Cel przyjęty i ustawiony: " + goal
          : proposal.status === "rejected"
            ? "Operator odrzucił proponowany cel: " + goal
            : "Propozycja celu zapisana (" + proposal.id + "); brak decyzji Operatora w tej sesji. Operator może ustawić cel poleceniem /goal.";
      return conversationResult(PROPOSE_GOAL, [{ key: "cel", value: goal }, { key: "decyzja", value: proposal.status }], text, proposal, criteria.map((item) => "- " + item).join("\n"));
    },
  };
}

/** WrapUp: model zapisuje podsumowanie pracy (wykonane, pozostałe, następne kroki) jako plik Markdown sesji. */
function createWrapUpTool(): ToolDefinition {
  return {
    name: WRAP_UP,
    title: "Podsumowanie pracy",
    description:
      "Zapisuje podsumowanie pracy rozmowy: wynik, wykonane i pozostałe pozycje, następne kroki i zmienione pliki; plik trafia do katalogu sesji i jest pokazany użytkownikowi.\n\n" +
      "# Instrukcje\n" +
      "- summary to zwięzły opis wyniku; completed, remaining, next_steps i files to listy.\n" +
      "- Należy użyć na końcu zadania albo przed przekazaniem pracy; rozmowa trwa dalej, zakończenie wykonuje EndConversation.\n\n" +
      "NIE należy używać do raportów pośrednich w trakcie pracy.\n\n" +
      "Przykład: summary „Dodano narzędzia rozmowy”, completed [„TodoWrite”], remaining [„testy E2E”].",
    inputSchema: {
      type: "object",
      properties: {
        summary: { type: "string", description: "Opis wyniku (do 4000 znaków)." },
        completed: { type: "array", items: { type: "string" }, description: "Wykonane pozycje. Domyślnie brak." },
        remaining: { type: "array", items: { type: "string" }, description: "Pozycje niewykonane. Domyślnie brak." },
        next_steps: { type: "array", items: { type: "string" }, description: "Zalecane następne kroki. Domyślnie brak." },
        files: { type: "array", items: { type: "string" }, description: "Zmienione pliki. Domyślnie brak." },
      },
      required: ["summary"],
      additionalProperties: false,
    },
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async run(input, context) {
      const summary = textField(input, "summary", { required: true, max: 4000 });
      const sections: Array<[string, string, string[]]> = [
        ["completed", "Wykonane", listField(input, "completed", { max: 100 })],
        ["remaining", "Pozostałe", listField(input, "remaining", { max: 100 })],
        ["next_steps", "Następne kroki", listField(input, "next_steps", { max: 50 })],
        ["files", "Pliki", listField(input, "files", { max: 200 })],
      ];
      const id = nextId(context, "wrap-up");
      const body = ["# Podsumowanie", "", summary, ...sections.filter(([, , items]) => items.length > 0).flatMap(([, title, items]) => ["", "## " + title, "", ...items.map((item) => "- " + item)])].join("\n");
      const path = join(areaDir(context), id + ".md");
      writeFileSync(path, body + "\n");
      const counts = Object.fromEntries(sections.map(([key, , items]) => [key, items.length]));
      const entries = [{ key: "plik", value: path }, ...sections.map(([, title, items]) => ({ key: title, value: String(items.length) }))];
      return conversationResult(WRAP_UP, entries, "Podsumowanie zapisane: " + path, { id, path, counts }, body);
    },
  };
}

/** EndConversation: model kończy rozmowę; host zamyka ją po bieżącej turze, ponowne wywołanie jest błędem. */
function createEndConversationTool(ports: ConversationPorts): ToolDefinition {
  return {
    name: END_CONVERSATION,
    title: "Zakończenie rozmowy",
    description:
      "Kończy rozmowę po bieżącej turze z podanym powodem i komunikatem końcowym dla użytkownika.\n\n" +
      "# Instrukcje\n" +
      "- reason: task_complete, user_request, abusive, off_topic, unrecoverable albo other.\n" +
      "- message to ostatni komunikat dla użytkownika; po wywołaniu nie należy wykonywać dalszej pracy.\n" +
      "- Rozmowa zakończona nie przyjmuje kolejnego EndConversation.\n\n" +
      "NIE należy kończyć rozmowy z pracą w toku ani wtedy, gdy użytkownik oczekuje odpowiedzi; podsumowanie przed końcem zapisuje WrapUp.\n\n" +
      "Przykład: reason „task_complete”, message „Zmiany są w PR #26.”.",
    inputSchema: {
      type: "object",
      properties: {
        reason: { type: "string", enum: [...END_REASONS], description: "Powód zakończenia." },
        message: { type: "string", description: "Komunikat końcowy dla użytkownika (do 2000 znaków). Domyślnie brak." },
      },
      required: ["reason"],
      additionalProperties: false,
    },
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async run(input, context) {
      const reason = enumField(input, "reason", END_REASONS);
      const message = textField(input, "message", { max: 2000 });
      const previous = readState<EndRequest | null>(context, "ended.json", null);
      if (previous !== null) throw new ToolError("already_ended", "The conversation already ended (" + previous.reason + ").");
      const request: EndRequest = { reason, message, at: context.clock.now() };
      writeState(context, "ended.json", request);
      await ports.end?.(request, context);
      const text = "Rozmowa zakończona (" + reason + ")." + (ports.end === undefined ? " Zakończenie zapisane w sesji; host nie obsługuje zamykania, rozmowa pozostaje otwarta." : " Host zamknie rozmowę po tej turze.");
      return conversationResult(END_CONVERSATION, [{ key: "powód", value: reason }], text, request, message);
    },
  };
}

export { END_CONVERSATION, END_REASONS, PROPOSE_GOAL, TODO_STATUSES, TODO_WRITE, WRAP_UP, createEndConversationTool, createProposeGoalTool, createTodoWriteTool, createWrapUpTool };
export type { TodoItem, TodoStatus };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
