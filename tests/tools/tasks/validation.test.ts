// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy walidacji pól zadania, list identyfikatorów, tagów, terminu i postępu.

import { expect, test } from "bun:test";
import { ToolError } from "../../../src/tools/tool.ts";
import { ASSIGNEE, CREATE_KEYS, UPDATE_KEYS, cleanIdList, cleanProgress, cleanTags, cleanText, normalize } from "../../../src/tools/tasks/validation.ts";
import { settings } from "./support.ts";

/** Ustawienia z wartościami domyślnymi. */
const S = settings();

/** Zwraca błąd narzędzia zgłoszony przez funkcję; brak błędu kończy test wyjątkiem. */
function error(fn: () => unknown): ToolError {
  try {
    fn();
  } catch (failure) {
    if (failure instanceof ToolError) return failure;
    throw failure;
  }
  throw new Error("expected a ToolError");
}

test("normalize skips null fields and rejects unknown keys with the list of allowed fields", () => {
  expect(normalize({ subject: "a", description: null }, CREATE_KEYS, true, S)).toEqual({ subject: "a" });
  const failure = error(() => normalize({ subject: "x", unknown: 1 }, CREATE_KEYS, true, S));
  expect(failure.code).toBe("invalid_argument");
  expect(failure.message).toContain("Fields unknown do not belong to a task");
  expect(failure.message).toContain("Allowed: " + CREATE_KEYS.join(", "));
  expect(error(() => normalize([1], CREATE_KEYS, true, S)).message).toBe("A task must be an object.");
});

test("subject is required when creating and text limits report the given length", () => {
  expect(error(() => normalize({}, CREATE_KEYS, true, S)).message).toBe("Field subject is required.");
  expect(error(() => normalize({ subject: "   " }, CREATE_KEYS, true, S)).message).toBe("Field subject must not be empty.");
  expect(error(() => normalize({ subject: "x".repeat(301) }, CREATE_KEYS, true, S)).message).toBe("Field subject may have at most 300 characters; 301 given.");
  expect(error(() => cleanText(5, "field", 10)).message).toBe("Field field must be a string.");
  expect(error(() => cleanText(null, "field", 10, true)).message).toBe("Field field is required.");
  expect(cleanText(null, "field", 10)).toBe("");
  expect(cleanText("x".repeat(10), "field", 10)).toBe("x".repeat(10));
  expect(error(() => cleanText("x".repeat(11), "field", 10)).message).toBe("Field field may have at most 10 characters; 11 given.");
});

test("status accepts deleted only in updates and priority accepts only four values", () => {
  expect(error(() => normalize({ subject: "a", status: "deleted" }, CREATE_KEYS, true, S)).code).toBe("invalid_argument");
  expect(normalize({ status: "deleted" }, UPDATE_KEYS, false, S)).toEqual({ status: "deleted" });
  expect(error(() => normalize({ status: "bogus" }, UPDATE_KEYS, false, S)).message).toContain("Field status accepts only: pending, in_progress, completed, blocked, cancelled, deleted");
  expect(error(() => normalize({ subject: "a", priority: "critical" }, CREATE_KEYS, true, S)).code).toBe("invalid_argument");
});

test("owner accepts a string or an agent number and rejects booleans", () => {
  expect(normalize({ subject: "a", [ASSIGNEE]: 7 }, CREATE_KEYS, true, S)[ASSIGNEE]).toBe("7");
  expect(normalize({ [ASSIGNEE]: "" }, UPDATE_KEYS, false, S)[ASSIGNEE]).toBe("");
  expect(error(() => normalize({ subject: "a", [ASSIGNEE]: true }, CREATE_KEYS, true, S)).message).toBe("Field owner must be a string or an agent number.");
});

test("tags must be a list of strings matching the pattern without duplicates and within the limit", () => {
  expect(cleanTags(["a.b", "c:d", "e/f", "#g", "h+i", "j@k", "l-m", "a.b"], "tags", S)).toEqual(["a.b", "c:d", "e/f", "#g", "h+i", "j@k", "l-m"]);
  expect(error(() => cleanTags("a", "tags", S)).message).toBe("Field tags must be a list of strings.");
  expect(error(() => cleanTags(["a b"], "tags", S)).message).toContain('Tag "a b" is invalid');
  expect(error(() => cleanTags(Array.from({ length: 21 }, (_, i) => "t" + i), "tags", S)).message).toBe("A task may have at most 20 tags.");
});

test("identifier lists accept hash numbers and integers, drop duplicates and allow refs only when creating", () => {
  expect(cleanIdList(["#12", 12, "13", "13"], "ids", S)).toEqual(["12", "13"]);
  for (const bad of [[true], ["a"], [null], [1.5], "12"]) expect(() => cleanIdList(bad, "ids", S)).toThrow(ToolError);
  expect(cleanIdList(["ref-a"], "blockedBy", S, true)).toEqual(["ref-a"]);
  expect(error(() => cleanIdList(["bad!"], "ids", S)).message).toBe('Identifier "bad!" in field ids is invalid; a task number is expected.');
  expect(error(() => cleanIdList(["bad!"], "blockedBy", S, true)).message).toContain("or a ref from this batch");
});

test("metadata must be an object within the serialized size limit", () => {
  expect(error(() => normalize({ subject: "a", metadata: [] }, CREATE_KEYS, true, S)).message).toBe("Field metadata must be an object.");
  expect(error(() => normalize({ subject: "a", metadata: { k: "x".repeat(8192) } }, CREATE_KEYS, true, S)).message).toContain("at most 8192 characters");
  expect(normalize({ subject: "a", metadata: { k: 1 } }, CREATE_KEYS, true, S)["metadata"]).toEqual({ k: 1 });
});

test("due accepts an empty value, a date or a date-time and rejects other text", () => {
  expect(normalize({ subject: "a", due: "2026-11-05" }, CREATE_KEYS, true, S)["due"]).toBe("2026-11-05");
  expect(normalize({ subject: "a", due: "2026-11-05T10:30:00Z" }, CREATE_KEYS, true, S)["due"]).toBe("2026-11-05T10:30:00Z");
  expect(normalize({ due: "" }, UPDATE_KEYS, false, S)["due"]).toBe("");
  expect(error(() => normalize({ subject: "a", due: "tomorrow" }, CREATE_KEYS, true, S)).message).toBe("Field due must have the form YYYY-MM-DD or YYYY-MM-DDTHH:MM[:SS][Z].");
});

test("estimate_min and progress accept integers within range and progress also accepts a digit string", () => {
  expect(normalize({ subject: "a", estimate_min: 0 }, CREATE_KEYS, true, S)["estimate_min"]).toBe(0);
  expect(normalize({ subject: "a", estimate_min: 100000 }, CREATE_KEYS, true, S)["estimate_min"]).toBe(100000);
  for (const bad of [-1, true, 1.5, 100001]) expect(error(() => normalize({ subject: "a", estimate_min: bad }, CREATE_KEYS, true, S)).message).toBe("Field estimate_min must be an integer number of minutes from 0 to 100000.");
  expect(cleanProgress(" 7 ", S)).toBe(7);
  expect(cleanProgress(0, S)).toBe(0);
  for (const bad of [101, -1, "x", true, null, 1.5]) expect(error(() => cleanProgress(bad, S)).message).toBe("Field progress must be an integer from 0 to 100.");
});

test("parent_id accepts a number or a ref and ref must start with a letter", () => {
  expect(normalize({ subject: "a", parent_id: "#3" }, CREATE_KEYS, true, S)["parent_id"]).toBe("3");
  expect(normalize({ subject: "a", parent_id: "first" }, CREATE_KEYS, true, S)["parent_id"]).toBe("first");
  expect(error(() => normalize({ subject: "a", parent_id: "abc def" }, CREATE_KEYS, true, S)).message).toBe("Field parent_id must be a task number.");
  expect(normalize({ parent_id: 7 }, UPDATE_KEYS, false, S)["parent_id"]).toBe("7");
  expect(normalize({ parent_id: "" }, UPDATE_KEYS, false, S)["parent_id"]).toBe("");
  for (const given of [true, false, 1.5, {}, ["3"]]) {
    const failure = error(() => normalize({ parent_id: given }, UPDATE_KEYS, false, S));
    expect(failure.code).toBe("invalid_argument");
    expect(failure.message).toBe("Field parent_id must be a task number.");
  }
  expect(normalize({ subject: "a", ref: "a_b.c-d" }, CREATE_KEYS, true, S)["ref"]).toBe("a_b.c-d");
  expect(error(() => normalize({ subject: "a", ref: "1abc" }, CREATE_KEYS, true, S)).message).toContain("Field ref must start with a letter");
});

test("short text fields have their own limits for comment, activeForm, done_when, done_summary and description", () => {
  expect(error(() => normalize({ comment: "x".repeat(401) }, UPDATE_KEYS, false, S)).message).toBe("Field comment may have at most 400 characters; 401 given.");
  expect(error(() => normalize({ activeForm: "x".repeat(401) }, UPDATE_KEYS, false, S)).code).toBe("invalid_argument");
  expect(error(() => normalize({ done_when: "x".repeat(401) }, UPDATE_KEYS, false, S)).code).toBe("invalid_argument");
  expect(error(() => normalize({ done_summary: "x".repeat(301) }, UPDATE_KEYS, false, S)).message).toBe("Field done_summary may have at most 300 characters; 301 given.");
  expect(error(() => normalize({ description: "x".repeat(20001) }, UPDATE_KEYS, false, S)).message).toContain("at most 20000 characters");
});
