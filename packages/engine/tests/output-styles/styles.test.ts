// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/output-styles/styles.test.ts
// Responsibility:   Test katalogu stylów odpowiedzi wbudowanych: zestaw i kolejność stylów, spójny układ instrukcji, obecność przypomnień tury oraz brak odwołań do obcych nazw produktów w opisach i instrukcjach.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import {
  BUILTIN_STYLES,
  DEFAULT_STYLE_DESCRIPTION,
  DEFAULT_STYLE_NAME,
  INSIGHTS_SECTION,
  builtinStyleRegistry,
} from "@danaco-code-cli/engine/output-styles/styles.ts";

function styleNamed(name: string) {
  const style = BUILTIN_STYLES.find((entry) => entry.name === name);
  if (style === undefined) throw new Error("Brak stylu " + name);
  return style;
}

test("the built-in registry maps the default name to null and lists five named styles", () => {
  const registry = builtinStyleRegistry();
  expect(registry.get(DEFAULT_STYLE_NAME)).toBeNull();
  expect([...registry.keys()]).toEqual(["default", "Proactive", "Concise", "Formal", "Explanatory", "Learning"]);
  expect(DEFAULT_STYLE_DESCRIPTION.length).toBeGreaterThan(0);
});

test("every built-in style keeps the coding instructions and carries a description, a prompt and a turn reminder", () => {
  for (const style of BUILTIN_STYLES) {
    expect(style.source).toBe("built-in");
    expect(style.keepCodingInstructions).toBe(true);
    expect(style.description.length).toBeGreaterThan(20);
    expect(style.description.length).toBeLessThanOrEqual(100);
    expect(style.prompt.length).toBeGreaterThan(200);
    expect(style.turnReminder?.length ?? 0).toBeGreaterThan(40);
  }
});

test("the instructions and descriptions are formal Polish text without foreign product names or English section headings", () => {
  for (const style of BUILTIN_STYLES) {
    const text = [style.description, style.prompt, style.turnReminder ?? "", style.waitingTurnReminder ?? ""].join("\n");
    expect(text).not.toMatch(/Claude|Anthropic/);
    expect(text).not.toContain("Style Active");
    expect(text).toMatch(/[ąćęłńóśźż]/);
  }
});

test("every built-in prompt states that the response language follows the user", () => {
  for (const style of BUILTIN_STYLES) expect(style.prompt).toContain("Język odpowiedzi wynika z języka, w którym pisze użytkownik");
});

test("the numbered rules of the plain styles are listed in sequence", () => {
  for (const name of ["Proactive", "Concise", "Formal"]) {
    const rules = styleNamed(name).prompt.match(/^\d+\. /gm) ?? [];
    expect(rules.map((rule) => Number.parseInt(rule, 10))).toEqual(rules.map((_, index) => index + 1));
    expect(rules.length).toBeGreaterThanOrEqual(6);
  }
});

test("the Proactive style forbids destructive actions and secret disclosure and carries a waiting reminder", () => {
  const proactive = styleNamed("Proactive");
  expect(proactive.prompt).toContain("Brak działań destrukcyjnych");
  expect(proactive.prompt).toContain("Brak wycieku danych");
  expect(proactive.turnReminder).toContain("Działaj samodzielnie");
  expect(proactive.waitingTurnReminder).toContain("zakończ turę teraz");
});

test("the Concise style leads with the result and keeps full detail for errors and warnings", () => {
  const concise = styleNamed("Concise");
  expect(concise.prompt).toContain("Wynik na początku");
  expect(concise.prompt).toContain("Poprawność przed zwięzłością");
  expect(concise.turnReminder).toContain("Odpowiadaj zwięźle");
  expect(concise.waitingTurnReminder).toBeUndefined();
});

test("the Formal style prescribes the register, the terminology and the orthography", () => {
  const formal = styleNamed("Formal");
  expect(formal.prompt).toContain("rejestrze formalnym");
  expect(formal.prompt).toContain("Terminologia");
  expect(formal.prompt).toContain("znakami diakrytycznymi");
  expect(formal.turnReminder).toContain("rejestr formalny");
});

test("the Explanatory style appends the shared insights section", () => {
  const explanatory = styleNamed("Explanatory");
  expect(explanatory.prompt).toContain("## Wgląd edukacyjny");
  expect(explanatory.prompt.endsWith(INSIGHTS_SECTION)).toBe(true);
  expect(explanatory.turnReminder).toContain("★ Wgląd");
});

test("the Learning style requests hands-on contributions with exactly one TODO(human) marker rule and ends with insights", () => {
  const learning = styleNamed("Learning");
  expect(learning.prompt).toContain("Nauka przez praktykę (Learn by Doing)");
  expect(learning.prompt).toContain("dokładnie jedna sekcja ze znacznikiem TODO(human)");
  expect(learning.prompt).toContain("TaskCreate");
  expect(learning.prompt).not.toContain("TodoList");
  expect(learning.prompt.endsWith(INSIGHTS_SECTION)).toBe(true);
  expect(learning.turnReminder).toContain("TODO(human)");
});

test("the insights section starts on a new line with its heading and fixes the frame width", () => {
  expect(INSIGHTS_SECTION.startsWith("\n## Wgląd edukacyjny\n")).toBe(true);
  expect(INSIGHTS_SECTION).toContain("`★ Wgląd " + "─".repeat(37) + "`");
  expect(INSIGHTS_SECTION).toContain("`" + "─".repeat(49) + "`");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
