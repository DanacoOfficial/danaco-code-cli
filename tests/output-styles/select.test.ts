// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { expect, test } from "bun:test";
import type { OutputStyle } from "../../src/output-styles/styles.ts";
import {
  buildOutputStyleRegistry,
  forcedPluginStyles,
  outputStyleFacts,
  outputStylePrompt,
  outputStyleTurnReminder,
  selectOutputStyle,
  shouldKeepCodingInstructions,
} from "../../src/output-styles/select.ts";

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
  expect([...registry.keys()]).toEqual(["default", "Proactive", "Concise", "Explanatory", "Learning"]);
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
