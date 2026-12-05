// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/service/side-question.test.ts
// Responsibility:   Testy sprawdzają pytanie poboczne: argumenty rozwidlenia pomijają flagi strumienia i tożsamości, odczyt wyniku bierze ostatni wiersz result, a brak odpowiedzi kończy się błędem.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { handleSideQuestion } from "@danaco-code-cli/engine/service/side-question.ts";
import { sideQuestionAnswer, sideQuestionArguments } from "@danaco-code-cli/engine/service/side-question.ts";

test("the fork arguments drop stream and session flags and keep profile flags", () => {
  const flags = ["--output-format=stream-json", "--verbose", "--debug"];
  const args = ["--input-format", "stream-json", ...flags];
  expect(sideQuestionArguments(args, "session-1", 10)).toEqual([
    "--debug",
    "--print",
    "--resume",
    "session-1",
    "--fork-session",
    "--output-format",
    "json",
    "--max-turns=10",
  ]);
});

test("an argument named like an object property is kept and does not stop the scan", () => {
  const args = ["constructor", "toString", "--debug"];
  expect(sideQuestionArguments(args, "s1", 10).slice(0, 3)).toEqual(["constructor", "toString", "--debug"]);
});

test("the answer is read from the last result line", () => {
  const stdout = '{"type":"system"}\n{"type":"result","result":"forty two"}\n';
  expect(sideQuestionAnswer(stdout)).toBe("forty two");
  expect(sideQuestionAnswer("not json\n")).toBe("");
  expect(sideQuestionAnswer('{"type":"result"}\n')).toBe("");
});

test("a side question runs the fork and returns the answer", async () => {
  const seen: { input: string; args: readonly string[] }[] = [];
  const run = async (input: string, args: readonly string[]) => {
    seen.push({ input, args });
    return { stdout: '{"type":"result","result":"here"}' };
  };
  const result = await handleSideQuestion({ question: "  how? " }, "s1", ["--verbose"], run);
  expect(result).toEqual({ ok: true, response: { response: "here", synthetic: false } });
  expect(seen[0]?.input).toBe("how?");
  expect(seen[0]?.args).toContain("--fork-session");
});

test("an empty question and a missing runner are refused", async () => {
  const run = async () => ({ stdout: "" });
  const empty = await handleSideQuestion({ question: "   " }, "s1", [], run);
  expect(empty).toEqual({ ok: false, error: "side_question: question must be a non-empty string" });
  const noRunner = await handleSideQuestion({ question: "hi" }, "s1", [], undefined);
  expect(noRunner).toEqual({
    ok: false,
    error: "Unsupported control request subtype: side_question",
    code: "unsupported_request",
  });
});

test("a fork without an answer reports the failure", async () => {
  const run = async () => ({ stdout: "", failure: "exit 1: boom" });
  const result = await handleSideQuestion({ question: "hi" }, "s1", [], run);
  expect(result).toEqual({ ok: false, error: "The side question got no answer (exit 1: boom)." });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
