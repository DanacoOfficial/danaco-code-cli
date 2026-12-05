// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/prompt/reply.ts
// Responsibility:   Moduł reply.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

interface AskedQuestion {
  text: string;
  options: string[];
}

/** Odpowiedź asystenta rozłożona na bloki formatu z promptu systemowego. */
interface ParsedReply {
  prompt: string | null;
  questions: AskedQuestion[];
  confirmations: string[];
  /** Tekst poza blokami: komentarz asystenta dla Operatora. */
  remarks: string;
}

const PROMPT_BLOCK = /<prompt>([\s\S]*)<\/prompt>/;
const QUESTION_BLOCK = /<pytanie>([\s\S]*?)<\/pytanie>/g;
const CONFIRM_BLOCK = /<do_potwierdzenia>([\s\S]*?)<\/do_potwierdzenia>/g;
const ITEM = /^\s*[-*•]\s+(.*\S)\s*$/;

function listItems(body: string): string[] {
  const items: string[] = [];
  for (const line of body.split("\n")) {
    const match = ITEM.exec(line);
    if (match !== null) items.push(match[1] ?? "");
    else if (line.trim() !== "" && items.length > 0) items[items.length - 1] += " " + line.trim();
    else if (line.trim() !== "") items.push(line.trim());
  }
  return items;
}

/** Pytanie: tekst do pierwszego wiersza listy, dalej warianty odpowiedzi. */
function questionOf(body: string): AskedQuestion | null {
  const text: string[] = [];
  const options: string[] = [];
  for (const line of body.trim().split("\n")) {
    const match = ITEM.exec(line);
    if (match !== null) options.push(match[1] ?? "");
    else if (options.length === 0) text.push(line);
    else if (line.trim() !== "") options[options.length - 1] += " " + line.trim();
  }
  const joined = text.join("\n").trim();
  return joined === "" ? null : { text: joined, options };
}

function parseReply(text: string): ParsedReply {
  const promptMatch = PROMPT_BLOCK.exec(text);
  const outside = promptMatch === null ? text : text.replace(promptMatch[0], "");
  const questions: AskedQuestion[] = [];
  for (const match of outside.matchAll(QUESTION_BLOCK)) {
    const question = questionOf(match[1] ?? "");
    if (question !== null) questions.push(question);
  }
  const confirmations: string[] = [];
  for (const match of outside.matchAll(CONFIRM_BLOCK)) confirmations.push(...listItems(match[1] ?? ""));
  const remarks = outside.replace(QUESTION_BLOCK, "").replace(CONFIRM_BLOCK, "").replace(/\n{3,}/g, "\n\n").trim();
  const prompt = promptMatch === null ? null : (promptMatch[1] ?? "").trim();
  return { prompt: prompt === "" ? null : prompt, questions, confirmations, remarks };
}

export { parseReply };
export type { AskedQuestion, ParsedReply };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
