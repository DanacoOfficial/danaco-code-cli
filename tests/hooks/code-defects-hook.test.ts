// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { scanSource } from "../../src/hooks/danaco/quality/code-defects/comments.ts";
import { commitMessagesFromCommand, proposedChange, sourceStyle } from "../../src/hooks/danaco/quality/code-defects/extract.ts";
import { codeDefectsHook } from "../../src/hooks/danaco/quality/code-defects/hook.ts";
import type { CodeDefectsDeps } from "../../src/hooks/danaco/quality/code-defects/hook.ts";
import { codeDefectsMessages } from "../../src/hooks/danaco/quality/code-defects/messages-source.ts";

const CLOCK = { now: () => 1731960000 * 1000, monotonicNow: () => 0, setTimeout: () => () => undefined };
const ROOT = "/danaco-nexus/danaco-projects/danaco-code/";

let workspace = "";

beforeAll(() => {
  workspace = mkdtempSync(join(tmpdir(), "danaco-defects-"));
});

afterAll(() => {
  rmSync(workspace, { recursive: true, force: true });
});

/** Buduje zależności hooka; `files` to treść istniejących plików według ścieżki. */
function depsFor(env: Record<string, string> = {}, files: Record<string, string> = {}): CodeDefectsDeps {
  return {
    messages: codeDefectsMessages(),
    env,
    clock: CLOCK,
    stateDirectory: join(workspace, "state"),
    workingDirectory: ROOT,
    readText: (path) => files[path],
  };
}

/** Zwraca zdarzenie `PreToolUse` narzędzia zapisu pliku o podanej ścieżce i treści. */
function write(path: string, content: string): Record<string, unknown> {
  return { hook_event_name: "PreToolUse", tool_name: "Write", session_id: "s1", tool_input: { file_path: path, content } };
}

/** Zwraca powód odmowy z wyniku hooka albo `undefined`. */
function denial(run: ReturnType<typeof codeDefectsHook>): string | undefined {
  return run.output?.hookSpecificOutput?.permissionDecisionReason;
}

test("a write that adds a numbered reference and an invented designation is refused before anything is written", () => {
  const content = "// Krok 3: pobiera dane (D-12).\nexport const total = 1;\n";
  const run = codeDefectsHook(write(ROOT + "src/x/total.ts", content), depsFor());
  expect(run.exitCode).toBe(0);
  expect(run.output?.hookSpecificOutput?.permissionDecision).toBe("deny");
  expect(denial(run)).toContain("[DANACO_RESOURCES_NOTICE]");
  expect(denial(run)).toContain("Nothing was written.");
  expect(denial(run)).toContain("line 1: label-with-hyphen:");
  expect(denial(run)).toContain("line 1: noun-number:");
  expect(denial(run)).toContain("wiersz 1: label-with-hyphen:");
  expect(run.output?.systemMessage).toBeTruthy();
});

test("a clean write is not blocked", () => {
  const content = "/** Zwraca sumę liczb z listy wejściowej. */\nexport function total(items: number[]): number {\n  return items.length;\n}\n";
  expect(codeDefectsHook(write(ROOT + "src/x/total.ts", content), depsFor())).toEqual({ exitCode: 0 });
});

test("an existing file with old defects can be edited when the added lines are clean", () => {
  const path = ROOT + "src/x/old.ts";
  const before = "// krok 3\nconst a = 1;\n";
  const deps = depsFor({}, { [path]: before });
  expect(codeDefectsHook(write(path, before + "const b = 2;\n"), deps)).toEqual({ exitCode: 0 });
  const refused = codeDefectsHook(write(path, before + "// etap 2\n"), deps);
  expect(denial(refused)).toContain("line 3: noun-number:");
  expect(denial(refused)).not.toContain("line 1:");
});

test("an edit is applied to the current content and only the new lines are checked", () => {
  const path = ROOT + "src/x/edit.ts";
  const deps = depsFor({}, { [path]: "function f() {\n  return 1;\n}\n" });
  const event = { tool_name: "Edit", tool_input: { file_path: path, old_string: "  return 1;", new_string: "  // sumuje\n  return 1;" } };
  expect(denial(codeDefectsHook(event, deps))).toContain("comment-in-logic");
  const clean = { tool_name: "Edit", tool_input: { file_path: path, old_string: "return 1", new_string: "return 2" } };
  expect(codeDefectsHook(clean, deps)).toEqual({ exitCode: 0 });
});

test("a list of edits and an edit whose fragment cannot be located are checked too", () => {
  const path = ROOT + "src/x/multi.ts";
  const deps = depsFor({}, { [path]: "const a = 1;\nconst b = 2;\n" });
  const batch = { tool_name: "Edit", tool_input: { file_path: path, edits: [{ old_string: "a = 1", new_string: "a = 2" }, { old_string: "b = 2", new_string: "step3 = 2" }] } };
  expect(denial(codeDefectsHook(batch, deps))).toContain("identifier-with-label-noun");
  const missing = { tool_name: "Edit", tool_input: { file_path: path, old_string: "not present", new_string: "console.log(1);" } };
  expect(denial(codeDefectsHook(missing, deps))).toContain("debug-log");
});

test("the observation mode writes the journal and does not block, the off mode does nothing", () => {
  const content = "// krok 3\nexport const total = 1;\n";
  const observed = codeDefectsHook(write(ROOT + "src/x/total.ts", content), depsFor({ DANACO_CODE_DEFECTS_MODE: "observe" }));
  expect(observed).toEqual({ exitCode: 0 });
  const journal = readFileSync(join(workspace, "state", "code-defects-observations.jsonl"), "utf8");
  expect(JSON.parse(journal.trim())).toEqual({
    time: "2024-11-18T20:00:00Z",
    session: "s1",
    tool: "Write",
    target: ROOT + "src/x/total.ts",
    rules: ["noun-number"],
    count: 1,
  });
  expect(codeDefectsHook(write(ROOT + "src/x/total.ts", content), depsFor({ DANACO_CODE_DEFECTS_MODE: "off" }))).toEqual({ exitCode: 0 });
});

test("exempt paths and file types without a comment style are not checked", () => {
  const content = "// krok 3\n";
  expect(codeDefectsHook(write(ROOT + "docs/a.ts", content), depsFor({ DANACO_CODE_DEFECTS_EXEMPT_PATHS: ROOT + "docs/" }))).toEqual({ exitCode: 0 });
  expect(codeDefectsHook(write(ROOT + "docs/a.md", "krok 3\n"), depsFor())).toEqual({ exitCode: 0 });
});

test("warnings alone are given to the model as context and do not block", () => {
  const content = "/** Zdarzenia wskazanego typu. */\nexport function events(): void {}\n";
  const run = codeDefectsHook(write(ROOT + "src/x/events.ts", content), depsFor());
  expect(run.output?.hookSpecificOutput?.permissionDecision).toBeUndefined();
  expect(run.output?.hookSpecificOutput?.additionalContext).toContain("telegraphic-comment");
});

test("a commit message in the commit tool and in the shell command is refused when it has defects", () => {
  const tool = codeDefectsHook({ tool_name: "mcp__Danaco__GitCommit", tool_input: { message: "feat(G01): dodaj plan (D-12)" } }, depsFor());
  expect(denial(tool)).toContain("Commit rejected");
  const shell = codeDefectsHook({ tool_name: "Bash", tool_input: { command: 'git add . && git commit -m "fix: etap 2 gotowy"' } }, depsFor());
  expect(denial(shell)).toContain("noun-number");
  const heredoc = 'git commit -m "$(cat <<\'EOF\'\nfeat: dodaj plan\n\n1. pierwsze\n2. drugie\nEOF\n)"';
  expect(denial(codeDefectsHook({ tool_name: "Bash", tool_input: { command: heredoc } }, depsFor()))).toContain("numbered-list-in-comment");
  expect(codeDefectsHook({ tool_name: "mcp__Danaco__GitCommit", tool_input: { message: "feat(cache): dodaj plan warstw" } }, depsFor())).toEqual({ exitCode: 0 });
  expect(codeDefectsHook({ tool_name: "Bash", tool_input: { command: "ls -la" } }, depsFor())).toEqual({ exitCode: 0 });
});

test("other tools, events that are not objects and calls without content are ignored", () => {
  expect(codeDefectsHook({ tool_name: "Read", tool_input: { file_path: ROOT + "a.ts" } }, depsFor())).toEqual({ exitCode: 0 });
  expect(codeDefectsHook("text", depsFor())).toEqual({ exitCode: 0 });
  expect(codeDefectsHook({ tool_name: "Write", tool_input: {} }, depsFor())).toEqual({ exitCode: 0 });
});

test("a failing file read ends with the hook error and does not block", () => {
  const deps = { ...depsFor(), readText: () => { throw new Error("disk failure"); } };
  const run = codeDefectsHook(write(ROOT + "src/x/a.ts", "const a = 1;\n"), deps);
  expect(run.exitCode).toBe(0);
  expect(run.stderr).toContain("danaco_code_defects_hook");
});

test("proposedChange builds the new content for a write, an edit and a created file", () => {
  const read = (path: string) => (path === "/p/a.ts" ? "one\ntwo\n" : undefined);
  expect(proposedChange({ file_path: "/p/a.ts", content: "new" }, "/", read)).toEqual({ path: "/p/a.ts", before: "one\ntwo\n", after: "new", newFile: false });
  expect(proposedChange({ file_path: "/p/a.ts", old_string: "two", new_string: "2" }, "/", read)).toEqual({ path: "/p/a.ts", before: "one\ntwo\n", after: "one\n2\n", newFile: false });
  expect(proposedChange({ file_path: "/p/a.ts", old_string: "o", new_string: "0", replace_all: true }, "/", read)?.after).toBe("0ne\ntw0\n");
  expect(proposedChange({ file_path: "/p/b.ts", old_string: "", new_string: "fresh" }, "/", read)).toEqual({ path: "/p/b.ts", before: undefined, after: "fresh", newFile: true });
  expect(proposedChange({ file_path: "rel/c.ts", content: "x" }, "/work", read)?.path).toBe("/work/rel/c.ts");
  expect(proposedChange({ content: "x" }, "/", read)).toBeUndefined();
  expect(proposedChange({ file_path: "/p/b.ts", old_string: "x", new_string: "y" }, "/", read)).toBeUndefined();
});

test("sourceStyle chooses the comment style from the extension and the interpreter line", () => {
  expect(sourceStyle("/p/a.ts", "")).toBe("slash");
  expect(sourceStyle("/p/a.go", "")).toBe("slash");
  expect(sourceStyle("/p/a.py", "")).toBe("hash");
  expect(sourceStyle("/p/hook", "#!/usr/bin/python3\n")).toBe("hash");
  expect(sourceStyle("/p/run", "#!/bin/bash\n")).toBeUndefined();
  expect(sourceStyle("/p/a.md", "")).toBeUndefined();
});

test("commitMessagesFromCommand reads message options, combined flags and embedded documents", () => {
  expect(commitMessagesFromCommand('git commit -m "a b" -m c')).toEqual(["a b", "c"]);
  expect(commitMessagesFromCommand("git commit -am 'x y'")).toEqual(["x y"]);
  expect(commitMessagesFromCommand('git commit --message="m n"')).toEqual(["m n"]);
  expect(commitMessagesFromCommand("git add . && git commit -m ok && git push")).toEqual(["ok"]);
  expect(commitMessagesFromCommand("git status")).toEqual([]);
  expect(commitMessagesFromCommand('git commit -m "unclosed')).toEqual([]);
});

test("the scanner separates comments from strings, templates, regular expressions and the code", () => {
  const source = 'const a = "// no";\nconst b = x.replace(/\\//g, "_"); // yes\n/** doc\n * two */\n// one\n// two\nconst c = `a // b`;\n';
  const scan = scanSource(source, "slash");
  expect(scan.comments.map((c) => [c.kind, c.startLine, c.endLine, c.standalone, c.lines.map((l) => l.text)])).toEqual([
    ["line", 2, 2, false, ["yes"]],
    ["doc", 3, 4, true, ["doc", "two"]],
    ["line", 5, 6, true, ["one", "two"]],
  ]);
  expect(scan.masked.split("\n")[0]).toBe('const a = "     ";');
  expect(scan.code.split("\n")[0]).toBe('const a = "// no";');
});

test("the scanner reads hash comments and docstrings and skips the interpreter line", () => {
  const source = '#!/usr/bin/python3\n"""Module text."""\nx = "a # no"  # yes\n\ndef f(a):\n    """Returns a."""\n    return a\n';
  const scan = scanSource(source, "hash");
  expect(scan.comments.map((c) => [c.kind, c.startLine, c.standalone, c.lines.map((l) => l.text)])).toEqual([
    ["doc", 2, true, ["Module text."]],
    ["line", 3, false, ["yes"]],
    ["doc", 6, true, ["Returns a."]],
  ]);
});
