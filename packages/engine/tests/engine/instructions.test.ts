// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/engine/instructions.test.ts
// Responsibility:   Testy instrukcji projektu w treści systemowej: składanie promptu, wczytanie plików DANACO.md z katalogu domowego sesji, przeładowanie po zmianie pliku i katalogu oraz pliki zagnieżdżone.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describeWithheld, openInstructions, readEngineKeys, systemPrompt } from "@danaco-code-cli/engine/engine/index.ts";
import type { InstructionsOptions } from "@danaco-code-cli/engine/engine/index.ts";
import type { EventInput } from "@danaco-code-cli/engine/core/index.ts";

const root = mkdtempSync(join(tmpdir(), "dcc-instructions-"));
const home = join(root, "home");
const project = join(root, "project");
mkdirSync(join(project, "pkg"), { recursive: true });
mkdirSync(join(home, ".danaco"), { recursive: true });
afterAll(() => rmSync(root, { recursive: true, force: true }));

const keys = readEngineKeys({});

interface Recorded {
  hooks: { target: string; payload: Record<string, unknown> }[];
  events: EventInput<unknown>[];
  notices: string[];
}

function ports(env: Record<string, string> = {}, cwd = project): { options: InstructionsOptions; recorded: Recorded } {
  const recorded: Recorded = { hooks: [], events: [], notices: [] };
  const options: InstructionsOptions = {
    env: { HOME: home, DANACO_CODE_CLI_CODE_CONFIG_DIR: join(home, ".danaco"), DANACO_CODE_CLI_MEMORY_DIR: join(root, "memory"), ...env },
    cwd,
    model: () => "danaco-haiku-4-5",
    window: () => 200000,
    sessionId: () => "s-1",
    hook: async (target, payload) => {
      recorded.hooks.push({ target, payload });
    },
    record: (event) => recorded.events.push(event),
    notify: (text) => recorded.notices.push(text),
  };
  return { options, recorded };
}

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

test("the user file comes from HOME of the session environment and precedes the project file", async () => {
  writeFileSync(join(project, "DANACO.md"), "Always run the tests.\n", "utf8");
  writeFileSync(join(home, ".danaco", "DANACO.md"), "Answer in Polish.\n", "utf8");
  const instructions = await openInstructions(ports().options);
  const text = instructions.text();
  expect(text).toContain(join(home, ".danaco", "DANACO.md"));
  expect(text.indexOf("Answer in Polish.")).toBeLessThan(text.indexOf("Always run the tests."));
  expect(instructions.segments().T0?.files).toEqual([join(home, ".danaco", "DANACO.md")]);
  expect(instructions.segments().T1?.files).toEqual([join(project, "DANACO.md")]);
});

test("switching the instructions off through the environment yields no files", async () => {
  const instructions = await openInstructions(ports({ DANACO_CODE_CLI_MEMORY_INSTRUCTIONS_ENABLED: "false" }).options);
  expect(instructions.text()).toBe("");
  expect(instructions.files()).toEqual([]);
});

test("the first refresh announces the start and a changed file is reloaded with file_changed", async () => {
  const { options, recorded } = ports();
  const instructions = await openInstructions(options);
  await instructions.refresh();
  expect(recorded.events.filter((event) => event.type === "memory.instructions_loaded").length).toBe(2);
  expect(recorded.hooks.every((call) => call.payload["load_reason"] === "session_start")).toBe(true);
  writeFileSync(join(project, "DANACO.md"), "Always run the full test suite.\n", "utf8");
  recorded.hooks.length = 0;
  await instructions.refresh();
  expect(instructions.text()).toContain("Always run the full test suite.");
  expect(recorded.hooks).toEqual([{ target: "InstructionsLoaded", payload: { file_path: join(project, "DANACO.md"), memory_type: "Project", load_reason: "file_changed" } }]);
  await instructions.refresh();
  expect(recorded.hooks).toHaveLength(1);
});

test("a changed working directory reloads the chain and a missing directory is refused", async () => {
  writeFileSync(join(project, "pkg", "DANACO.md"), "Package rule.\n", "utf8");
  const { options, recorded } = ports();
  const instructions = await openInstructions(options);
  await instructions.setCwd("pkg");
  expect(instructions.cwd()).toBe(join(project, "pkg"));
  expect(instructions.text()).toContain("Package rule.");
  expect(recorded.hooks.find((call) => call.target === "CwdChanged")?.payload).toEqual({ old_cwd: project, new_cwd: join(project, "pkg") });
  await instructions.setCwd("missing");
  expect(recorded.notices.at(-1)).toContain("is not a directory");
});

test("a nested file is attached to the tool result once and the withheld files are described", async () => {
  const instructions = await openInstructions(ports().options);
  const execute = instructions.nested(async () => ({ content: "read", isError: false }), []);
  const signal = new AbortController().signal;
  const first = await execute({ name: "Read", input: { file_path: join(project, "pkg", "a.ts") } }, signal);
  expect(first.content).toContain(`<system-reminder>\nContents of ${join(project, "pkg", "DANACO.md")}:\n\nPackage rule.`);
  const second = await execute({ name: "Read", input: { file_path: join(project, "pkg", "b.ts") } }, signal);
  expect(second.content).toBe("read");
  expect(describeWithheld([])).toBe("");
  expect(describeWithheld([{ path: "/a/DANACO.md", why: "read failed" }])).toContain("/a/DANACO.md: read failed");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
