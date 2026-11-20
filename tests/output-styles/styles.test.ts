// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { expect, test } from "bun:test";
import {
  BUILTIN_STYLES,
  DEFAULT_STYLE_NAME,
  INSIGHTS_SECTION,
  builtinStyleRegistry,
} from "../../src/output-styles/styles.ts";

test("the built-in registry maps the default name to null and lists four named styles", () => {
  const registry = builtinStyleRegistry();
  expect(registry.get(DEFAULT_STYLE_NAME)).toBeNull();
  expect([...registry.keys()]).toEqual(["default", "Proactive", "Concise", "Explanatory", "Learning"]);
});

test("every built-in style is sourced in-engine and keeps the coding instructions", () => {
  for (const style of BUILTIN_STYLES) {
    expect(style.source).toBe("built-in");
    expect(style.keepCodingInstructions).toBe(true);
    expect(style.prompt.length).toBeGreaterThan(0);
  }
});

test("the Proactive style carries both turn reminders and activates its header", () => {
  const proactive = BUILTIN_STYLES.find((style) => style.name === "Proactive");
  expect(proactive?.prompt).toContain("# Proactive Style Active");
  expect(proactive?.turnReminder).toContain("Execute autonomously");
  expect(proactive?.waitingTurnReminder).toContain("end your turn now");
});

test("the Concise style activates its header and declares a terse turn reminder", () => {
  const concise = BUILTIN_STYLES.find((style) => style.name === "Concise");
  expect(concise?.prompt).toContain("# Concise Style Active");
  expect(concise?.turnReminder).toContain("Be concise");
  expect(concise?.waitingTurnReminder).toBeUndefined();
});

test("the Explanatory style activates its header and appends the shared Insights section", () => {
  const explanatory = BUILTIN_STYLES.find((style) => style.name === "Explanatory");
  expect(explanatory?.prompt).toContain("# Explanatory Style Active");
  expect(explanatory?.prompt).toContain("## Insights");
  expect(explanatory?.prompt.endsWith(INSIGHTS_SECTION)).toBe(true);
});

test("the Learning style requests hands-on contributions and ends with Insights", () => {
  const learning = BUILTIN_STYLES.find((style) => style.name === "Learning");
  expect(learning?.prompt).toContain("# Learning Style Active");
  expect(learning?.prompt).toContain("**Learn by Doing**");
  expect(learning?.prompt.endsWith(INSIGHTS_SECTION)).toBe(true);
});

test("the Insights section starts on a new line with its heading", () => {
  expect(INSIGHTS_SECTION.startsWith("\n## Insights\n")).toBe(true);
});
