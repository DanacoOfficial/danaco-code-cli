// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { expect, test } from "bun:test";
import { programsGuard } from "../../src/hooks/danaco/handlers/programs.ts";
import { deleteGuard, isLiteralAbsolutePath } from "../../src/hooks/danaco/handlers/guard.ts";
import { languagePolicy } from "../../src/hooks/danaco/handlers/language.ts";
import { workModeGate } from "../../src/hooks/danaco/handlers/work.ts";

test("programsGuard denies a program whose description was not read in the session", () => {
  const outcome = programsGuard({ toolName: "Bash", program: "ffmpeg9", describedPrograms: new Set(), optionalSkill: false });
  expect(outcome.action).toBe("deny");
  expect(outcome.notice).toContain("Skill not read");
});

test("programsGuard allows a described program, an optional-skill program and a call with no program", () => {
  expect(programsGuard({ toolName: "Bash", program: "ffmpeg9", describedPrograms: new Set(["ffmpeg9"]), optionalSkill: false }).action).toBe("allow");
  expect(programsGuard({ toolName: "Bash", program: "rg", describedPrograms: new Set(), optionalSkill: true }).action).toBe("allow");
  expect(programsGuard({ toolName: "Read", describedPrograms: new Set(), optionalSkill: false }).action).toBe("allow");
});

test("deleteGuard requires a full literal absolute path and rejects variables or relative targets", () => {
  expect(deleteGuard("rm -rf /danaco-nexus/projects/x").action).toBe("allow");
  expect(deleteGuard("rm -rf $ROOT").action).toBe("deny");
  expect(deleteGuard("rm -rf ../x").action).toBe("deny");
  expect(deleteGuard("cd /tmp && rm -rf /tmp/x").action).toBe("deny");
  expect(deleteGuard("rm -rf").action).toBe("deny");
  expect(deleteGuard("ls -la /tmp").action).toBe("allow");
});

test("isLiteralAbsolutePath accepts a plain absolute path and rejects substitutions", () => {
  expect(isLiteralAbsolutePath("/a/b.ts")).toBe(true);
  expect(isLiteralAbsolutePath("relative/x")).toBe(false);
  expect(isLiteralAbsolutePath("/a/$(x)")).toBe(false);
});

test("languagePolicy denies text containing a forbidden term and allows clean text", () => {
  expect(languagePolicy("to jest tekst z zakazanym slowem", ["zakazanym"]).action).toBe("deny");
  expect(languagePolicy("zwykly tekst", ["inne"]).action).toBe("allow");
});

test("workModeGate enforces read-only, shell and file-write locks", () => {
  expect(workModeGate("Write", new Set(["read-only"])).action).toBe("deny");
  expect(workModeGate("Bash", new Set(["read-only"])).action).toBe("deny");
  expect(workModeGate("Bash", new Set(["bash"])).action).toBe("deny");
  expect(workModeGate("Edit", new Set(["file-write"])).action).toBe("deny");
  expect(workModeGate("Read", new Set(["read-only"])).action).toBe("allow");
  expect(workModeGate("Write", new Set()).action).toBe("allow");
});

import { ask, context } from "../../src/hooks/danaco/handlers/outcome.ts";

test("the outcome constructors carry a notice for ask and context results", () => {
  expect(ask("please confirm").action).toBe("ask");
  expect(ask("please confirm").notice).toBe("please confirm");
  expect(context("session note").action).toBe("context");
});
