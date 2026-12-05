// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/output-styles/select.test.ts
// Responsibility:   Moduł select.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { DEFAULT_STYLE_DESCRIPTION } from "@danaco-code-cli/engine/output-styles/styles.ts";
import type { OutputStyle } from "@danaco-code-cli/engine/output-styles/styles.ts";
import {
  buildOutputStyleRegistry,
  forcedPluginStyles,
  listOutputStyles,
  outputStyleFacts,
  outputStylePrompt,
  outputStyleTurnReminder,
  resolveOutputStyle,
  selectOutputStyle,
  shouldKeepCodingInstructions,
  suggestStyleNames,
} from "@danaco-code-cli/engine/output-styles/select.ts";

function style(partial: Partial<OutputStyle> & { name: string }): OutputStyle {
  return {
    description: "",
    prompt: "prompt-" + partial.name,
    source: "user",
    keepCodingInstructions: false,
    ...partial,
  };
}

test("an empty set of layers yields exactly the built-in registry", () => {
  const registry = buildOutputStyleRegistry();
  expect([...registry.keys()]).toEqual(["default", "Proactive", "Concise", "Formal", "Explanatory", "Learning"]);
});

test("later layers override earlier ones and built-ins by name", () => {
  const registry = buildOutputStyleRegistry({
    plugin: [style({ name: "Proactive", source: "plugin", prompt: "from-plugin" })],
    user: [style({ name: "Proactive", source: "user", prompt: "from-user" })],
    project: [style({ name: "Custom", source: "project", prompt: "from-project" })],
    policy: [style({ name: "Custom", source: "policy", prompt: "from-policy" })],
  });
  expect(registry.get("Proactive")?.prompt).toBe("from-user");
  expect(registry.get("Proactive")?.source).toBe("user");
  expect(registry.get("Custom")?.prompt).toBe("from-policy");
});

test("selecting the default name resolves to null, an unknown name also to null", () => {
  const registry = buildOutputStyleRegistry();
  expect(selectOutputStyle(registry, "default")).toBeNull();
  expect(selectOutputStyle(registry, "Nonexistent")).toBeNull();
});

test("selecting a named style resolves to its definition", () => {
  const registry = buildOutputStyleRegistry();
  expect(selectOutputStyle(registry, "Explanatory")?.name).toBe("Explanatory");
});

test("a forced plugin style wins over the selected name", () => {
  const forced = style({ name: "team:House", source: "plugin", forceForPlugin: true, keepCodingInstructions: true });
  const registry = buildOutputStyleRegistry({ plugin: [forced] });
  expect(selectOutputStyle(registry, "default")?.name).toBe("team:House");
  expect(forcedPluginStyles(registry).map((entry) => entry.name)).toEqual(["team:House"]);
});

test("coding instructions are kept for the default style and for styles that opt in", () => {
  expect(shouldKeepCodingInstructions(null)).toBe(true);
  expect(shouldKeepCodingInstructions(style({ name: "Keep", keepCodingInstructions: true }))).toBe(true);
  expect(shouldKeepCodingInstructions(style({ name: "Drop", keepCodingInstructions: false }))).toBe(false);
});

test("the prompt, turn reminder and facts helpers reflect the active style", () => {
  expect(outputStylePrompt(null)).toBeUndefined();
  expect(outputStyleFacts(null)).toBeNull();
  const active = style({ name: "Terse", keepCodingInstructions: true, turnReminder: "stay short" });
  expect(outputStylePrompt(active)).toBe("prompt-Terse");
  expect(outputStyleTurnReminder(active)).toBe("stay short");
  expect(outputStyleFacts(active)).toEqual({ name: "Terse", isKeepingCodingInstructions: true });
});

test("style names are matched regardless of letter case for every built-in style", () => {
  const registry = buildOutputStyleRegistry();
  for (const name of ["Proactive", "Concise", "Formal", "Explanatory", "Learning"]) {
    expect(selectOutputStyle(registry, name.toLowerCase())?.name).toBe(name);
    expect(selectOutputStyle(registry, name.toUpperCase())?.name).toBe(name);
  }
  expect(selectOutputStyle(registry, "DEFAULT")).toBeNull();
  expect(resolveOutputStyle(registry, "  Default ")).toEqual({ kind: "resolved", name: "default", style: null });
});

test("an unknown name yields a readable message listing the available styles", () => {
  const registry = buildOutputStyleRegistry();
  const resolved = resolveOutputStyle(registry, "nonexistent");
  expect(resolved.kind).toBe("unknown");
  if (resolved.kind === "unknown") {
    expect(resolved.requested).toBe("nonexistent");
    expect(resolved.message).toBe(
      "Nieznany styl odpowiedzi „nonexistent”. Dostępne style: default, Proactive, Concise, Formal, Explanatory, Learning.",
    );
  }
});

test("an exact match wins and an ambiguous case-insensitive match is reported as unknown", () => {
  const registry = buildOutputStyleRegistry({
    user: [style({ name: "Terse" }), style({ name: "TERSE", prompt: "upper" })],
  });
  expect(selectOutputStyle(registry, "TERSE")?.prompt).toBe("upper");
  expect(selectOutputStyle(registry, "Terse")?.prompt).toBe("prompt-Terse");
  expect(resolveOutputStyle(registry, "terse").kind).toBe("unknown");
});

test("a mistyped name is accompanied by a suggestion of the similar style", () => {
  const registry = buildOutputStyleRegistry();
  const resolved = resolveOutputStyle(registry, "Concize");
  expect(resolved.kind === "unknown" ? resolved.message : "").toContain("Czy chodziło o: Concise?");
  expect(suggestStyleNames(registry, "expl")).toEqual(["Explanatory"]);
  expect(suggestStyleNames(registry, "formall")).toEqual(["Formal"]);
  expect(suggestStyleNames(registry, "zzzzzzzz")).toEqual([]);
  expect(suggestStyleNames(registry, "  ")).toEqual([]);
});

test("the listing marks the active style and describes every registry entry in registry order", () => {
  const registry = buildOutputStyleRegistry({ user: [style({ name: "Mine", description: "Mój styl" })] });
  const entries = listOutputStyles(registry, "Concise");
  expect(entries.map((entry) => entry.name)).toEqual(["default", "Proactive", "Concise", "Formal", "Explanatory", "Learning", "Mine"]);
  expect(entries.filter((entry) => entry.active).map((entry) => entry.name)).toEqual(["Concise"]);
  expect(entries[0]).toMatchObject({ name: "default", description: DEFAULT_STYLE_DESCRIPTION, source: "built-in", active: false });
  expect(entries.at(-1)).toMatchObject({ name: "Mine", description: "Mój styl", source: "user" });
});

test("a forced plugin style is reported as resolved even for an unknown name", () => {
  const forced = style({ name: "team:House", source: "plugin", forceForPlugin: true });
  const registry = buildOutputStyleRegistry({ plugin: [forced] });
  expect(resolveOutputStyle(registry, "nonexistent")).toEqual({ kind: "resolved", name: "team:House", style: forced });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
