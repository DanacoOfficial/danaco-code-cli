// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/interaction/ask-user-question.test.ts
// Responsibility:   Testy narzędzia AskUserQuestion: walidacja pytań i wariantów, port interakcji oraz brak portu.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { ASK_USER_QUESTION, createAskUserQuestionTool, parseQuestions } from "@danaco-code-cli/engine/tools/interaction/ask-user-question.ts";
import type { AskQuestion, AskReply } from "@danaco-code-cli/engine/tools/interaction/ask-user-question.ts";
import { toolContext } from "../toolctx.ts";

const QUESTION: AskQuestion = {
  question: "Który wariant wdrożyć?",
  header: "Wariant",
  multiSelect: false,
  options: [{ label: "A", description: "wariant A" }, { label: "B", preview: "git diff" }],
};

test("AskUserQuestion forwards parsed questions to the port and returns answers", async () => {
  let seen: readonly AskQuestion[] = [];
  const reply: AskReply = { answers: [{ header: "Wariant", selected: ["A"] }], response: "wybrano A" };
  const tool = createAskUserQuestionTool({ ask: async (questions) => { seen = questions; return reply; } });
  const result = await tool.run({ questions: [QUESTION] }, toolContext());
  expect(seen).toHaveLength(1);
  expect(seen[0]?.options[1]?.preview).toBe("git diff");
  const data = result.data as Record<string, unknown>;
  expect(data["answers"]).toEqual([{ header: "Wariant", selected: ["A"] }]);
  expect(result.text).toContain("wybrano A");
});

test("AskUserQuestion fails without an interaction port", async () => {
  await expect(createAskUserQuestionTool().run({ questions: [QUESTION] }, toolContext())).rejects.toThrow(/not available/);
});

test("parseQuestions rejects empty option lists, missing fields and too many questions", () => {
  expect(() => parseQuestions({ questions: [] })).toThrow(/at least one question/);
  expect(() => parseQuestions({ questions: [{ question: "q", header: "h", multiSelect: false, options: [] }] })).toThrow(/at least one option/);
  expect(() => parseQuestions({ questions: [{ question: "q", header: "h", options: [{ label: "A" }] }] })).toThrow(/multiSelect/);
  expect(() => parseQuestions({ questions: [{ question: "q", header: "h", multiSelect: false, options: [{}] }] })).toThrow(/label/);
  const many = Array.from({ length: 5 }, () => QUESTION);
  expect(() => parseQuestions({ questions: many })).toThrow(/up to 4/);
});

test("the AskUserQuestion schema requires questions and is read-only", () => {
  const tool = createAskUserQuestionTool();
  expect(tool.name).toBe(ASK_USER_QUESTION);
  expect(tool.inputSchema.required).toEqual(["questions"]);
  expect(tool.sideEffects).toBe("read");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
