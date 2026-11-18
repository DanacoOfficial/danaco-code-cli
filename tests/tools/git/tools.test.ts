// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy narzędzi podsystemu git przez rejestr: rejestracja, GitBranch, GitCommit i wyjście.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { systemClock } from "../../../src/shared/index.ts";
import { ToolRegistry } from "../../../src/tools/tool.ts";
import { FOOTER, GIT_TOOLS, diffHunks, finalizeText, gitInstructions, registerGit, storeDiff } from "../../../src/tools/git/index.ts";
import { call, git, makeFixture, write } from "./helpers.ts";
import type { Fixture } from "./helpers.ts";

/** Repozytorium i kontekst bieżącego testu. */
let fx: Fixture;
beforeEach(() => {
  fx = makeFixture();
});
afterEach(() => fx.cleanup());

test("registry: the six tools register under the original names in order, with annotations and description sections", () => {
  expect(GIT_TOOLS.map((tool) => tool.name)).toEqual(["GitStatus", "GitDiff", "GitLog", "GitShow", "GitBranch", "GitCommit"]);
  const registry = new ToolRegistry();
  registerGit(registry);
  expect(registry.names()).toEqual(["GitBranch", "GitCommit", "GitDiff", "GitLog", "GitShow", "GitStatus"]);
  for (const tool of GIT_TOOLS) {
    expect(tool.description).toContain("# Instrukcje");
    expect(tool.description).toContain("NIE należy używać");
    expect(tool.description).toContain("Przykład:");
    expect(tool.annotations?.openWorldHint).toBe(false);
    expect(tool.annotations?.destructiveHint).toBe(false);
    expect(tool.annotations?.readOnlyHint).toBe(tool.sideEffects === "read");
    expect(tool.annotations?.idempotentHint).toBe(tool.sideEffects === "read");
  }
  expect(GIT_TOOLS.filter((tool) => tool.sideEffects === "write").map((tool) => tool.name)).toEqual(["GitBranch", "GitCommit"]);
  expect(gitInstructions()).toContain(FOOTER);
});

test("GitBranch tool: list shows the current branch as a table, create with switch moves, switch returns, and delete, missing name and absent branch fail", async () => {
  const listed = await call(fx, "GitBranch");
  expect(listed.result?.text).toContain("* work");
  expect(listed.result?.view.root.kind).toBe("table");
  expect((listed.result?.data as { current: string; count: number }).current).toBe("work");
  expect(fx.requests.length).toBe(0);
  const created = await call(fx, "GitBranch", { action: "create", name: "feat/tools", switch: true });
  expect(created.result?.text).toContain("current branch: feat/tools");
  expect(fx.requests[0]).toMatchObject({ tool: "GitBranch", sideEffects: "write", target: fx.root });
  const back = await call(fx, "GitBranch", { action: "switch", name: "work" });
  expect((back.result?.data as { current: string }).current).toBe("work");
  expect((await call(fx, "GitBranch", { action: "create" })).error?.code).toBe("invalid_argument");
  expect((await call(fx, "GitBranch", { action: "delete", name: "feat/tools" })).error?.code).toBe("invalid_argument");
  expect((await call(fx, "GitBranch", { action: "switch", name: "absent" })).error?.code).toBe("invalid_argument");
});

test("GitBranch tool: a denied or asked permission decision stops the write with a permission error and leaves branches untouched", async () => {
  fx.decision = { behavior: "deny", reason: "policy" };
  const denied = await call(fx, "GitBranch", { action: "create", name: "feat/denied" });
  expect(denied.error?.code).toBe("permission");
  expect(denied.error?.message).toContain("policy");
  fx.decision = { behavior: "ask" };
  const asked = await call(fx, "GitBranch", { action: "create", name: "feat/asked" });
  expect(asked.error?.code).toBe("permission");
  expect(asked.error?.message).toContain("confirmation");
  expect(git(fx.root, ["branch", "--list"])).not.toContain("feat/");
});

test("GitCommit tool: a commit stores a diff_ref, appends the footer, returns a panel with a diff and reports no_match when nothing is left", async () => {
  write(fx.root, "a.txt", "changed\n");
  const outcome = await call(fx, "GitCommit", { message: "fix(core): via tool", files: ["a.txt"] });
  expect(outcome.error).toBeUndefined();
  expect(outcome.result?.text).toContain("work");
  expect(outcome.result?.view.root.kind).toBe("panel");
  expect(outcome.result?.view.root.children?.[0]?.kind).toBe("diff");
  const data = outcome.result?.data as { diff_ref: string; short: string; stat: string };
  expect(existsSync(data.diff_ref)).toBe(true);
  expect(readFileSync(data.diff_ref, "utf8")).toContain("+changed");
  expect(outcome.result?.text).toContain("1 file changed");
  expect(fx.requests[0]).toMatchObject({ tool: "GitCommit", sideEffects: "write", target: fx.root });
  expect(git(fx.root, ["log", "-1", "--format=%B"])).toContain(FOOTER);
  const nothing = await call(fx, "GitCommit", { message: "fix(core): nothing", all: true });
  expect(nothing.error?.code).toBe("no_match");
});

test("GitCommit tool: all=true commits new files and the text names the branch, short hash and subject", async () => {
  write(fx.root, "n.txt", "n\n");
  const outcome = await call(fx, "GitCommit", { message: "feat(core): all", all: true });
  const data = outcome.result?.data as { short: string; branch: string; subject: string };
  expect(outcome.result?.text?.startsWith("work " + data.short + ": feat(core): all")).toBe(true);
  expect([data.branch, data.subject]).toEqual(["work", "feat(core): all"]);
});

test("GitCommit tool: missing scope, a bad message, files as a string, an empty file name, a missing message and a protected branch are rejected", async () => {
  write(fx.root, "a.txt", "changed\n");
  for (const input of [{ message: "fix(core): x" }, { message: "zły", files: ["a.txt"] }, { message: "fix(core): x", files: "a.txt" }, { message: "fix(core): x", files: [""] }, { files: ["a.txt"] }]) {
    const outcome = await call(fx, "GitCommit", input);
    expect(outcome.error?.code).toBe("invalid_argument");
  }
  const tooLong = await call(fx, "GitCommit", { message: "fix(core): " + "x".repeat(20000), files: ["a.txt"] });
  expect(tooLong.error?.code).toBe("invalid_argument");
  git(fx.root, ["switch", "-q", "-c", "master"]);
  expect((await call(fx, "GitCommit", { message: "fix(core): x", files: ["a.txt"] })).error?.code).toBe("permission");
  fx.decision = { behavior: "deny" };
  git(fx.root, ["switch", "-q", "work"]);
  expect((await call(fx, "GitCommit", { message: "fix(core): x", files: ["a.txt"] })).error?.code).toBe("permission");
  expect(git(fx.root, ["rev-list", "--count", "HEAD"]).trim()).toBe("1");
});

test("output: storeDiff writes a masked .diff file and skips empty patches, finalizeText cuts on a line boundary with a file reference, diffHunks splits per file", () => {
  const directory = join(fx.session, "preview");
  expect(storeDiff(directory, "x", "   \n", systemClock)).toBe("");
  const path = storeDiff(directory, "repo-worktree", "diff --git a/x b/x\n+API_TOKEN=abcdefghijklmnopqrstuvwxyz\n", systemClock);
  expect(path.endsWith("-repo-worktree.diff")).toBe(true);
  expect(readFileSync(path, "utf8")).toContain("API_TOKEN=[MASKED: credential value]");
  const text = Array.from({ length: 200 }, (_, index) => "line " + index).join("\n");
  const short = finalizeText(text, 100000, "x", directory, systemClock);
  expect(short).toEqual({ text, cut: false, path: "" });
  const cut = finalizeText(text, 500, "GitDiff", directory, systemClock);
  expect(cut.cut).toBe(true);
  expect(cut.text).toMatch(/\.\.\.\[\+\d+L, file=.+\]$/);
  expect(cut.text.split("\n").slice(0, -1).every((line) => line.startsWith("line "))).toBe(true);
  expect(readFileSync(cut.path, "utf8")).toBe(text);
  const hunks = diffHunks("diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1 +1 @@\n-one\n+two\n ctx\ndiff --git a/b b/b\n+new\n");
  expect(hunks.length).toBe(2);
  expect(hunks[0]?.header).toBe("diff --git a/a b/a");
  expect(hunks[0]?.lines.map((line) => line.kind)).toEqual(["ctx", "ctx", "ctx", "del", "add", "ctx"]);
  expect(hunks[1]?.lines[0]).toEqual({ kind: "add", text: "new" });
});
