// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy bloków promptu systemowego: granica statyczny/dynamiczny, segmenty i bloki projektu.

import { expect, test } from "bun:test";
import { assembleSystemBlocks, buildSystemPrompt, withheldNotice } from "../../src/engine/instructions.ts";
import type { MemorySession } from "../../src/engine/pipeline-ports.ts";
import type { InstructionFile, InstructionType } from "../../src/memory/index.ts";

function file(path: string, type: InstructionType, content: string): InstructionFile {
  return { path, type, content, contentDiffersFromDisk: false };
}

function fakeMemory(files: InstructionFile[]): MemorySession {
  return {
    files: () => files,
    loadedEvents: () => [],
    contentLimits: () => ({ limitChars: 0, totalLimitChars: 0, totalChars: 0, filesOverLimit: [], totalOverLimit: false, largest: [] }),
    reloadForCwd: () => false,
    instructionsHash: () => "",
  };
}

test("the static prefix becomes a single static block and no memory yields no dynamic blocks", () => {
  const parts = buildSystemPrompt("BASE", fakeMemory([]));
  expect(parts.staticBlocks).toEqual([{ type: "text", text: "BASE" }]);
  expect(parts.dynamicBlocks).toEqual([]);
  expect(parts.projectBlocks.size).toBe(0);
  expect(parts.globalStrategy).toBe(false);
  expect(parts.withheld).toEqual([]);
});

test("memory files become dynamic blocks labelled by their cache segment", () => {
  const files = [
    file("/home/.danaco/DANACO.md", "User", "Answer in Polish."),
    file("/proj/DANACO.md", "Project", "Run the tests."),
    file("/proj/.danaco/DANACO.local.md", "Local", "Local note."),
    file("/proj/mem.md", "AutoMem", "Remembered fact."),
    file("/policy", "Managed", "Policy."),
  ];
  const parts = buildSystemPrompt("BASE", fakeMemory(files));
  expect(parts.dynamicBlocks.map((block) => block.segment)).toEqual(["T0", "T1", "T1", "T2", "T0"]);
  expect(parts.dynamicBlocks[0]?.text).toBe("# /home/.danaco/DANACO.md\n\nAnswer in Polish.");
});

test("project blocks collect only the Project and Local instruction blocks", () => {
  const files = [
    file("/home/.danaco/DANACO.md", "User", "User note."),
    file("/proj/DANACO.md", "Project", "Run the tests."),
    file("/proj/.danaco/DANACO.local.md", "Local", "Local note."),
    file("/proj/mem.md", "AutoMem", "Remembered fact."),
  ];
  const parts = buildSystemPrompt("BASE", fakeMemory(files));
  expect([...parts.projectBlocks]).toEqual(["# /proj/DANACO.md\n\nRun the tests.", "# /proj/.danaco/DANACO.local.md\n\nLocal note."]);
});

test("the options carry the global strategy and a copied withheld list into the parts", () => {
  const withheld = ["/a/DANACO.md: read failed"];
  const parts = buildSystemPrompt("BASE", fakeMemory([]), { globalStrategy: true, withheld });
  expect(parts.globalStrategy).toBe(true);
  expect(parts.withheld).toEqual(withheld);
  expect(parts.withheld).not.toBe(withheld);
});

test("the block text trims the file content under the path header", () => {
  const parts = buildSystemPrompt("BASE", fakeMemory([file("/p/DANACO.md", "Project", "  padded  \n")]));
  expect(parts.dynamicBlocks[0]?.text).toBe("# /p/DANACO.md\n\npadded");
});

test("assembleSystemBlocks inserts the boundary marker between static and dynamic blocks", () => {
  const parts = buildSystemPrompt("BASE", fakeMemory([file("/p/DANACO.md", "Project", "X")]));
  expect(assembleSystemBlocks(parts, "__B__")).toEqual([
    { type: "text", text: "BASE" },
    { type: "text", text: "__B__" },
    { type: "text", text: "# /p/DANACO.md\n\nX" },
  ]);
});

test("assembleSystemBlocks omits the boundary marker when there are no dynamic blocks", () => {
  const parts = buildSystemPrompt("BASE", fakeMemory([]));
  expect(assembleSystemBlocks(parts, "__B__")).toEqual([{ type: "text", text: "BASE" }]);
});

test("withheldNotice lists the skipped files and stays empty when none were skipped", () => {
  expect(withheldNotice([])).toBe("");
  expect(withheldNotice(["/a/DANACO.md: read failed"])).toBe("Some instruction files were not loaded:\n- /a/DANACO.md: read failed");
});
