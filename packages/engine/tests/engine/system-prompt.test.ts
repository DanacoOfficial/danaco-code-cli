// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/engine/system-prompt.test.ts
// Responsibility:   Testy treści systemowej sesji: część stała ze stylem odpowiedzi, granica statyczny/dynamiczny oraz pliki pamięci jako instrukcje projektu za częścią dynamiczną.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { parseSystemPrompt } from "@danaco-code-cli/engine/cache/system-blocks.ts";
import { readEngineKeys, styledSystemBase, systemPrompt, withToolPrompt } from "@danaco-code-cli/engine/engine/index.ts";
import { instructionSegments, mergeInstructions, segmentTexts } from "@danaco-code-cli/engine/memory/index.ts";
import type { InstructionFile, InstructionType } from "@danaco-code-cli/engine/memory/index.ts";
import type { OutputStyle } from "@danaco-code-cli/engine/output-styles/styles.ts";

const keys = readEngineKeys({});
const MARKER = "__B__";
const DYNAMIC = `Working directory: /work\nPlatform: ${process.platform}`;

function file(path: string, type: InstructionType, content: string): InstructionFile {
  return { path, type, content, contentDiffersFromDisk: false };
}

function style(partial: Partial<OutputStyle> & { name: string }): OutputStyle {
  return { description: "", prompt: "prompt-" + partial.name, source: "user", keepCodingInstructions: false, ...partial };
}

test("without memory files the prompt holds the stable part, the marker and the directory part only", () => {
  const parsed = parseSystemPrompt(systemPrompt(keys, "/work", mergeInstructions([]), MARKER), MARKER);
  expect(parsed.parts).toEqual([keys.systemPrompt, MARKER, DYNAMIC]);
  expect(parsed.instructions).toEqual([]);
});

test("memory files of one segment follow the dynamic part as one instructions block in merge order", () => {
  const files = [file("/home/.danaco/DANACO.md", "User", "Answer in Polish."), file("/home/.danaco/rules/r.md", "User", "Use bun.")];
  const parsed = parseSystemPrompt(systemPrompt(keys, "/work", mergeInstructions(files), MARKER), MARKER);
  expect(parsed.parts.slice(0, 3)).toEqual([keys.systemPrompt, MARKER, DYNAMIC]);
  expect(parsed.instructions).toEqual(["Project instructions:\n\n# /home/.danaco/DANACO.md\n\nAnswer in Polish.\n\n# /home/.danaco/rules/r.md\n\nUse bun."]);
});

test("memory files of the T0, T1 and T2 segments become separate instructions blocks in segment order", () => {
  const files = [file("/p/DANACO.md", "Project", "Use bun."), file("/home/.danaco/DANACO.md", "User", "Answer in Polish."), file("/m/MEMORY.md", "AutoMem", "- [tests](t.md)")];
  const segments = segmentTexts(instructionSegments(files));
  const parsed = parseSystemPrompt(systemPrompt(keys, "/work", segments, MARKER), MARKER);
  expect(parsed.instructions).toEqual(["Project instructions:\n\n# /home/.danaco/DANACO.md\n\nAnswer in Polish.", "# /p/DANACO.md\n\nUse bun.", "# /m/MEMORY.md\n\n- [tests](t.md)"]);
  expect(parsed.parts.slice(3)).toEqual(parsed.instructions);
});

test("the instruction text trims the file content under the path header", () => {
  expect(mergeInstructions([file("/p/DANACO.md", "Project", "  padded  \n")])).toBe("# /p/DANACO.md\n\npadded");
});

test("the boundary marker stands on its own line between the stable and the dynamic part", () => {
  const text = systemPrompt(keys, "/work", "", MARKER);
  expect(text).toBe(`${keys.systemPrompt}\n${MARKER}\n${DYNAMIC}`);
  expect(parseSystemPrompt(keys.systemPrompt, MARKER).parts).toEqual([keys.systemPrompt]);
});

test("the default style keeps the coding instructions, a style may drop them and adds its own prompt", () => {
  expect(styledSystemBase(keys, null)).toBe(keys.systemPrompt);
  const dropped = styledSystemBase(keys, style({ name: "Drop" }));
  expect(dropped.startsWith("# Styl odpowiedzi: Drop\n\n")).toBe(true);
  expect(dropped.endsWith("\n\nprompt-Drop")).toBe(true);
  expect(dropped).not.toContain(keys.systemPrompt);
  const kept = styledSystemBase(keys, style({ name: "Keep", keepCodingInstructions: true }));
  expect(kept.startsWith(keys.systemPrompt + "\n\n# Styl odpowiedzi: Keep\n\n")).toBe(true);
  expect(kept.endsWith("\n\nprompt-Keep")).toBe(true);
});

test("the styled base becomes the stable part ahead of the boundary marker", () => {
  const stable = styledSystemBase(keys, style({ name: "Keep", keepCodingInstructions: true }));
  const parsed = parseSystemPrompt(systemPrompt({ ...keys, systemPrompt: stable }, "/work", "", MARKER), MARKER);
  expect(parsed.parts).toEqual([stable, MARKER, DYNAMIC]);
});

test("the tool instruction is a separate engine key that a replaced system prompt keeps", () => {
  expect(keys.systemPrompt).not.toContain("work-N");
  expect(keys.toolPrompt).toContain("work-N");
  const replaced = readEngineKeys({ DANACO_CODE_CLI_ENGINE_SYSTEM_PROMPT: "Odpowiadaj krótko." });
  expect(replaced.toolPrompt).toBe(keys.toolPrompt);
  expect(withToolPrompt(replaced.systemPrompt, replaced.toolPrompt)).toBe(`Odpowiadaj krótko.\n\n${keys.toolPrompt}`);
  expect(withToolPrompt("Odpowiadaj krótko.", "  ")).toBe("Odpowiadaj krótko.");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
