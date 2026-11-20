// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy treści systemowej sesji: część stała ze stylem odpowiedzi, granica statyczny/dynamiczny
// oraz pliki pamięci jako instrukcje projektu za częścią dynamiczną.

import { expect, test } from "bun:test";
import { parseSystemPrompt } from "../../src/cache/system-blocks.ts";
import { readEngineKeys, styledSystemBase, systemPrompt, withheldNotice } from "../../src/engine/index.ts";
import { mergeInstructions } from "../../src/memory/index.ts";
import type { InstructionFile, InstructionType } from "../../src/memory/index.ts";
import type { OutputStyle } from "../../src/output-styles/styles.ts";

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
  expect(parsed.instructions).toBeUndefined();
});

test("memory files follow the dynamic part as one instructions block in merge order", () => {
  const files = [file("/home/.danaco/DANACO.md", "User", "Answer in Polish."), file("/p/DANACO.md", "Project", "Use bun.")];
  const parsed = parseSystemPrompt(systemPrompt(keys, "/work", mergeInstructions(files), MARKER), MARKER);
  expect(parsed.parts.slice(0, 3)).toEqual([keys.systemPrompt, MARKER, DYNAMIC]);
  expect(parsed.instructions).toBe("Project instructions:\n\n# /home/.danaco/DANACO.md\n\nAnswer in Polish.\n\n# /p/DANACO.md\n\nUse bun.");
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
  expect(styledSystemBase(keys, style({ name: "Drop" }))).toBe("prompt-Drop");
  expect(styledSystemBase(keys, style({ name: "Keep", keepCodingInstructions: true }))).toBe(keys.systemPrompt + "\n\nprompt-Keep");
});

test("the styled base becomes the stable part ahead of the boundary marker", () => {
  const stable = styledSystemBase(keys, style({ name: "Keep", keepCodingInstructions: true }));
  const parsed = parseSystemPrompt(systemPrompt({ ...keys, systemPrompt: stable }, "/work", "", MARKER), MARKER);
  expect(parsed.parts).toEqual([stable, MARKER, DYNAMIC]);
});

test("withheldNotice lists the skipped files and stays empty when none were skipped", () => {
  expect(withheldNotice([])).toBe("");
  expect(withheldNotice(["/a/DANACO.md: read failed"])).toBe("Some instruction files were not loaded:\n- /a/DANACO.md: read failed");
});
