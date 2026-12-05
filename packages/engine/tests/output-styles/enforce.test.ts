// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/output-styles/enforce.test.ts
// Responsibility:   Test egzekwowania stylu odpowiedzi: składanie sekcji stylu w konfiguracji systemowej oraz stan przypomnień dołączanych do rozmowy na początku tury, po kompakcji i po zmianie stylu.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { StyleReminders, composeStyledSystem, reminderText } from "@danaco-code-cli/engine/output-styles/enforce.ts";
import { BUILTIN_STYLES } from "@danaco-code-cli/engine/output-styles/styles.ts";
import type { OutputStyle } from "@danaco-code-cli/engine/output-styles/styles.ts";

function style(partial: Partial<OutputStyle> & { name: string }): OutputStyle {
  return { description: "", prompt: "prompt-" + partial.name, source: "user", keepCodingInstructions: false, ...partial };
}

const CONCISE = BUILTIN_STYLES.find((entry) => entry.name === "Concise") as OutputStyle;
const PROACTIVE = BUILTIN_STYLES.find((entry) => entry.name === "Proactive") as OutputStyle;

test("the default style leaves the base instructions untouched", () => {
  expect(composeStyledSystem("BASE", null)).toBe("BASE");
});

test("a style that keeps the coding instructions follows them in a separate section with the precedence rule", () => {
  const composed = composeStyledSystem("BASE", style({ name: "Keep", keepCodingInstructions: true }));
  expect(composed.startsWith("BASE\n\n# Styl odpowiedzi: Keep\n\n")).toBe(true);
  expect(composed).toContain("także po kompakcji kontekstu");
  expect(composed).toContain("pierwszeństwo ma styl");
  expect(composed).toContain("pierwszeństwo ma polecenie użytkownika");
  expect(composed.endsWith("prompt-Keep")).toBe(true);
});

test("a style that drops the coding instructions replaces them with its own section", () => {
  const composed = composeStyledSystem("BASE", style({ name: "Drop" }));
  expect(composed.startsWith("# Styl odpowiedzi: Drop\n\n")).toBe(true);
  expect(composed).not.toContain("BASE");
});

test("a style name with control characters cannot break the heading and is shortened", () => {
  const composed = composeStyledSystem("BASE", style({ name: "Ev\nil\u0007" + "x".repeat(200) }));
  const heading = composed.split("\n").find((line) => line.startsWith("# Styl odpowiedzi:")) ?? "";
  expect(heading).not.toContain("\u0007");
  expect(heading.length).toBeLessThanOrEqual("# Styl odpowiedzi: ".length + 80);
  expect(composed.split("\n").filter((line) => line.startsWith("# Styl odpowiedzi:")).length).toBe(1);
});

test("the reminder of a named style is wrapped as a system reminder and quotes the style reminder", () => {
  const text = reminderText(CONCISE, "Concise", false);
  expect(text?.startsWith("<system-reminder>\nObowiązuje styl odpowiedzi „Concise”. ")).toBe(true);
  expect(text).toContain(CONCISE.turnReminder ?? "");
  expect(text?.endsWith("\n</system-reminder>")).toBe(true);
});

test("a style without its own reminder receives the generic one", () => {
  expect(reminderText(style({ name: "Mine" }), "Mine", false)).toContain("Stosuj wytyczne tego stylu");
});

test("the waiting reminder replaces the turn reminder only for a style that defines it", () => {
  expect(reminderText(PROACTIVE, "Proactive", true)).toContain("zakończ turę teraz");
  expect(reminderText(PROACTIVE, "Proactive", false)).not.toContain("zakończ turę teraz");
  expect(reminderText(CONCISE, "Concise", true)).toContain(CONCISE.turnReminder ?? "");
});

test("a change of style announces the new style and revokes the guidance of the previous one", () => {
  expect(reminderText(CONCISE, "default", false)).toContain("Włączono styl odpowiedzi „Concise”.");
  const switched = reminderText(CONCISE, "Formal", false);
  expect(switched).toContain("Zmieniono styl odpowiedzi z „Formal” na „Concise”");
  expect(switched).toContain("wcześniejsze wytyczne stylu „Formal” przestają obowiązywać");
});

test("returning to the default style revokes the previous style and the default style alone sends nothing", () => {
  expect(reminderText(null, "Concise", false)).toContain("Styl odpowiedzi „Concise” został wyłączony");
  expect(reminderText(null, "default", false)).toBeUndefined();
});

test("a reminder is issued once after each request and not otherwise", () => {
  const reminders = new StyleReminders("Concise");
  expect(reminders.take(CONCISE, true, false)).toEqual([]);
  reminders.markDue();
  expect(reminders.take(CONCISE, true, false)).toHaveLength(1);
  expect(reminders.take(CONCISE, true, false)).toEqual([]);
  reminders.markDue();
  expect(reminders.take(CONCISE, true, false)).toHaveLength(1);
});

test("the style change is reported once and the following reminder is plain", () => {
  const reminders = new StyleReminders("Concise");
  reminders.markDue();
  expect(reminders.take(PROACTIVE, true, false)[0]).toContain("Zmieniono styl odpowiedzi z „Concise” na „Proactive”");
  reminders.markDue();
  const next = reminders.take(PROACTIVE, true, false)[0] ?? "";
  expect(next).not.toContain("Zmieniono styl");
  expect(next).toContain("Obowiązuje styl odpowiedzi „Proactive”.");
});

test("a return to the default style is reported once and then nothing is sent", () => {
  const reminders = new StyleReminders("Concise");
  reminders.markDue();
  expect(reminders.take(null, true, false)[0]).toContain("został wyłączony");
  reminders.markDue();
  expect(reminders.take(null, true, false)).toEqual([]);
});

test("disabled reminders send nothing and leave the announced style unchanged", () => {
  const reminders = new StyleReminders("default");
  reminders.markDue();
  expect(reminders.take(CONCISE, false, false)).toEqual([]);
  reminders.markDue();
  expect(reminders.take(CONCISE, true, false)[0]).toContain("Włączono styl odpowiedzi „Concise”.");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
