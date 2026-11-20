// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy instrukcji projektu w treści systemowej: składanie promptu i ładowanie plików DANACO.md.

import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describeWithheld, loadSystemInstructions, readEngineKeys, systemPrompt } from "../../src/engine/index.ts";

const root = mkdtempSync(join(tmpdir(), "dcc-instructions-"));
const home = join(root, "home");
const project = join(root, "project");
mkdirSync(home, { recursive: true });
mkdirSync(project, { recursive: true });
afterAll(() => rmSync(root, { recursive: true, force: true }));

const keys = readEngineKeys({});

test("the system prompt without instructions contains only the configured text, the boundary marker, the directory and the platform", () => {
  const text = systemPrompt(keys, "/work");
  expect(text).toBe(`${keys.systemPrompt}\n__SYSTEM_PROMPT_DYNAMIC_BOUNDARY__\nWorking directory: /work\nPlatform: ${process.platform}`);
});

test("the system prompt never carries a foreign identity literal", () => {
  const text = systemPrompt(keys, "/work", "# rules\n\nBe brief.");
  expect(text).not.toContain("You are Claude");
  expect(text).not.toContain("You are a Claude agent");
});

test("project instructions are appended after the base prompt when they exist", () => {
  const text = systemPrompt(keys, "/work", "# rules\n\nBe brief.");
  expect(text.startsWith(systemPrompt(keys, "/work"))).toBe(true);
  expect(text.endsWith("Be brief.")).toBe(true);
  expect(text).toContain("Project instructions:");
});

test("blank instructions leave the system prompt unchanged", () => {
  expect(systemPrompt(keys, "/work", "  \n")).toBe(systemPrompt(keys, "/work"));
});

test("a project file with the configured name is loaded and merged", async () => {
  writeFileSync(join(project, "DANACO.md"), "Always run the tests.\n", "utf8");
  const loaded = await loadSystemInstructions({}, project, home);
  expect(loaded.fileCount).toBeGreaterThanOrEqual(1);
  expect(loaded.text).toContain("Always run the tests.");
});

test("a user file from the configuration directory is loaded as well", async () => {
  mkdirSync(join(home, ".danaco"), { recursive: true });
  writeFileSync(join(home, ".danaco", "DANACO.md"), "Answer in Polish.\n", "utf8");
  const loaded = await loadSystemInstructions({}, project, home);
  expect(loaded.text).toContain("Answer in Polish.");
  expect(loaded.text.indexOf("Answer in Polish.")).toBeLessThan(loaded.text.indexOf("Always run the tests."));
});

test("switching the instructions off through the environment yields an empty result", async () => {
  const loaded = await loadSystemInstructions({ DANACO_MEMORY_INSTRUCTIONS_ENABLED: "false" }, project, home);
  expect(loaded).toEqual({ text: "", fileCount: 0, withheld: [] });
});

test("the withheld files are described in one message and nothing is said when none were skipped", () => {
  expect(describeWithheld({ text: "", fileCount: 0, withheld: [] })).toBe("");
  const message = describeWithheld({ text: "", fileCount: 0, withheld: ["/a/DANACO.md: read failed"] });
  expect(message).toContain("/a/DANACO.md: read failed");
});
