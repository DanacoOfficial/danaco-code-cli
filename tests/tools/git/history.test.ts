// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy historii podsystemu git: GitLog, GitShow i GitDiff wraz z walidacją rewizji.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { diff, log, renderLog, show } from "../../../src/tools/git/index.ts";
import { call, expectError, git, makeFixture, write } from "./helpers.ts";
import type { Fixture } from "./helpers.ts";

/** Repozytorium i kontekst bieżącego testu. */
let fx: Fixture;
beforeEach(() => {
  fx = makeFixture();
});

/** Dokłada trzy rewizje zmieniające a.txt (v0, v1, v2) do repozytorium testowego. */
function addHistory(): void {
  for (let index = 0; index < 3; index += 1) {
    write(fx.root, "a.txt", "v" + index + "\n");
    git(fx.root, ["commit", "-q", "-am", "fix(core): change " + index]);
  }
}
afterEach(() => fx.cleanup());

test("log: pages of max_count commits expose next_skip until the history is exhausted and the text points at the next page", async () => {
  addHistory();
  const first = await log(fx.runner, fx.root, { maxCount: 2, skip: 0 });
  expect(first.commits.map((c) => c.subject)).toEqual(["fix(core): change 2", "fix(core): change 1"]);
  expect(first.next_skip).toBe(2);
  const rest = await log(fx.runner, fx.root, { maxCount: 2, skip: 2 });
  expect(rest.commits.map((c) => c.subject)).toEqual(["fix(core): change 0", "feat(core): initial"]);
  expect(rest.next_skip).toBeNull();
  expect(renderLog(first)).toContain("…next from skip=2");
});

test("log: grep, author, paths, since/until and range filters narrow the history and an empty result renders No commits", async () => {
  addHistory();
  expect((await log(fx.runner, fx.root, { grep: "change 1", maxCount: 30, skip: 0 })).count).toBe(1);
  expect((await log(fx.runner, fx.root, { author: "Test User", maxCount: 30, skip: 0 })).count).toBe(4);
  expect((await log(fx.runner, fx.root, { author: "nikt", maxCount: 30, skip: 0 })).count).toBe(0);
  expect((await log(fx.runner, fx.root, { paths: ["src/b.py"], maxCount: 30, skip: 0 })).count).toBe(1);
  expect((await log(fx.runner, fx.root, { since: "2000-01-01", until: "tomorrow", maxCount: 30, skip: 0 })).count).toBe(4);
  expect((await log(fx.runner, fx.root, { range: "HEAD~2..HEAD", maxCount: 30, skip: 0 })).count).toBe(2);
  expect(renderLog({ commits: [], count: 0, next_skip: null })).toBe("No commits.");
});

test("log: refs such as tags are rendered, an empty repository yields no commits and an unknown range propagates the error", async () => {
  addHistory();
  git(fx.root, ["tag", "v1"]);
  expect(renderLog(await log(fx.runner, fx.root, { maxCount: 1, skip: 0 }))).toContain("v1");
  const fresh = join(fx.base, "fresh");
  mkdirSync(fresh);
  git(fresh, ["init", "-q", "-b", "main"]);
  expect((await log(fx.runner, fresh, { maxCount: 30, skip: 0 })).commits).toEqual([]);
  await expectError(log(fx.runner, fx.root, { range: "nie-ma-takiej", maxCount: 30, skip: 0 }), "invalid_argument");
  await expectError(log(fx.runner, fx.root, { range: "--all", maxCount: 30, skip: 0 }), "invalid_argument");
});

test("show: metadata, numstat totals, patch, stat mode, path narrowing, body and rejected option-like revisions", async () => {
  addHistory();
  const result = await show(fx.runner, fx.root, { context: 3 });
  expect(result.subject).toBe("fix(core): change 2");
  expect([result.file_count, result.added, result.removed]).toEqual([1, 1, 1]);
  expect(result.patch).toContain("+v2");
  const stat = await show(fx.runner, fx.root, { rev: "HEAD~1", stat: true, context: 3 });
  expect(stat.patch).toContain("a.txt");
  expect((await show(fx.runner, fx.root, { rev: "HEAD~3", paths: ["src/b.py"], context: 3 })).file_count).toBe(1);
  await expectError(show(fx.runner, fx.root, { rev: "--output=x", context: 3 }), "invalid_argument");
  write(fx.root, "a.txt", "body\n");
  git(fx.root, ["commit", "-q", "-am", "fix(core): with body\n\nLong explanation."]);
  expect((await show(fx.runner, fx.root, { context: 3 })).body).toBe("Long explanation.");
});

test("diff: worktree, staged and empty states report mode, counts and the patch", async () => {
  expect((await diff(fx.runner, fx.root, { context: 3 })).empty).toBe(true);
  write(fx.root, "a.txt", "one\nthree\n");
  const result = await diff(fx.runner, fx.root, { context: 3 });
  expect([result.mode, result.file_count, result.added, result.removed]).toEqual(["worktree", 1, 1, 1]);
  expect(result.patch).toContain("+three");
  expect((await diff(fx.runner, fx.root, { staged: true, context: 3 })).empty).toBe(true);
  git(fx.root, ["add", "a.txt"]);
  expect((await diff(fx.runner, fx.root, { staged: true, context: 3 })).mode).toBe("staged");
  expect((await diff(fx.runner, fx.root, { context: 3 })).empty).toBe(true);
});

test("diff: range mode, stat output, path narrowing and zero context behave like the original", async () => {
  write(fx.root, "a.txt", "one\nthree\n");
  git(fx.root, ["commit", "-q", "-am", "fix(core): edit"]);
  const result = await diff(fx.runner, fx.root, { base: "HEAD~1", target: "HEAD", context: 3 });
  expect(result.mode).toBe("range");
  expect(result.patch).toContain("+three");
  expect((await diff(fx.runner, fx.root, { base: "HEAD~1", stat: true, context: 3 })).patch).toContain("1 file changed");
  expect((await diff(fx.runner, fx.root, { base: "HEAD~1", target: "HEAD", paths: ["src/b.py"], context: 3 })).empty).toBe(true);
  expect((await diff(fx.runner, fx.root, { base: "HEAD~1", target: "HEAD", context: 0 })).patch).not.toContain("\n one");
});

test("diff: a binary file is marked binary with zero line counts", async () => {
  writeFileSync(join(fx.root, "bin.dat"), Buffer.from(Array.from({ length: 1024 }, (_, i) => i % 256)));
  git(fx.root, ["add", "bin.dat"]);
  const result = await diff(fx.runner, fx.root, { staged: true, context: 3 });
  expect(result.files[0]?.binary).toBe(true);
  expect(result.added).toBe(0);
});

test("diff: target without base, staged with target and option-like base are invalid_argument", async () => {
  const noBase = await expectError(diff(fx.runner, fx.root, { target: "HEAD", context: 3 }), "invalid_argument");
  expect(noBase.message).toContain("requires field base");
  await expectError(diff(fx.runner, fx.root, { staged: true, base: "HEAD~0", target: "HEAD", context: 3 }), "invalid_argument");
  await expectError(diff(fx.runner, fx.root, { base: "-p", context: 3 }), "invalid_argument");
});

test("GitDiff tool: a worktree diff stores a .diff file in the session preview directory and returns a diff view", async () => {
  write(fx.root, "a.txt", "one\nthree\n");
  const { result } = await call(fx, "GitDiff");
  expect(result?.text).toContain("+three");
  const data = result?.data as { diff_ref: string; added: number; removed: number; files: unknown[]; mode: string };
  expect(existsSync(data.diff_ref)).toBe(true);
  expect(data.diff_ref.startsWith(join(fx.session, "preview", "diffs"))).toBe(true);
  expect(readFileSync(data.diff_ref, "utf8")).toContain("+three");
  expect([data.added, data.removed, data.files.length, data.mode]).toEqual([1, 1, 1, "worktree"]);
  expect(result?.view.root.kind).toBe("panel");
  expect(result?.view.root.children?.[0]?.kind).toBe("diff");
});

test("GitDiff tool: an empty diff reports no differences without a diff_ref and the panel has no diff child", async () => {
  const { result } = await call(fx, "GitDiff");
  expect(result?.text).toContain("No differences");
  expect((result?.data as { diff_ref: string }).diff_ref).toBe("");
  expect(result?.view.root.children).toBeUndefined();
});

test("GitDiff tool: staged, stat, paths and base/target with context are accepted while bad combinations are rejected", async () => {
  write(fx.root, "a.txt", "one\nthree\n");
  git(fx.root, ["add", "a.txt"]);
  expect((await call(fx, "GitDiff", { staged: true, paths: ["a.txt"] })).result?.text).toContain("+three");
  expect((await call(fx, "GitDiff", { staged: true, stat: true })).result?.text).toContain("1 file changed");
  git(fx.root, ["commit", "-q", "-m", "fix(core): edit"]);
  expect((await call(fx, "GitDiff", { base: "HEAD~1", target: "HEAD", context: 1 })).result?.text).toContain("+three");
  expect((await call(fx, "GitDiff", { target: "HEAD" })).error?.code).toBe("invalid_argument");
  expect((await call(fx, "GitDiff", { paths: "a.txt" })).error?.code).toBe("invalid_argument");
  expect((await call(fx, "GitDiff", { paths: ["../x"] })).error?.code).toBe("invalid_argument");
});

test("GitDiff tool: a long diff is cut at the result limit with a file reference holding the full text", async () => {
  write(fx.root, "big.txt", Array.from({ length: 5000 }, (_, index) => "line " + index + "\n").join(""));
  git(fx.root, ["add", "big.txt"]);
  const { result } = await call(fx, "GitDiff", { staged: true });
  expect(result?.text).toContain("file=");
  expect((result?.text ?? "").length).toBeLessThan(12000);
  const path = /file=(\S+)\]/.exec(result?.text ?? "")?.[1] ?? "";
  expect(existsSync(path)).toBe(true);
  expect(readFileSync(path, "utf8")).toContain("line 4999");
});

test("GitLog tool: pagination data, timeline view, text rendering and rejected arguments", async () => {
  addHistory();
  const { result } = await call(fx, "GitLog", { max_count: 1 });
  const data = result?.data as { count: number; next_skip: number | null };
  expect([data.count, data.next_skip]).toEqual([1, 1]);
  expect(result?.text).toContain("fix(core): change 2");
  expect(result?.view.root.kind).toBe("timeline");
  expect((await call(fx, "GitLog", { range: "--all" })).error?.code).toBe("invalid_argument");
  expect((await call(fx, "GitLog", { max_count: 0 })).error?.code).toBe("invalid_argument");
  expect((await call(fx, "GitLog", { max_count: 501 })).error?.code).toBe("invalid_argument");
});

test("GitShow tool: HEAD is shown with a diff_ref, stat with paths narrows the output and an unknown revision fails", async () => {
  addHistory();
  const { result } = await call(fx, "GitShow", { rev: "HEAD~3" });
  expect(result?.text).toContain("feat(core): initial");
  expect(result?.text).toContain("+print(1)");
  const data = result?.data as { diff_ref: string; file_count: number };
  expect(existsSync(data.diff_ref)).toBe(true);
  expect(data.file_count).toBe(2);
  expect((await call(fx, "GitShow", { stat: true, paths: ["src/b.py"], rev: "HEAD~3" })).result?.text).toContain("src/b.py");
  expect((await call(fx, "GitShow", { rev: "nie-ma-takiej" })).error?.code).toBe("invalid_argument");
});

test("GitShow tool: an empty commit has no patch, no diff_ref and no error", async () => {
  git(fx.root, ["commit", "-q", "--allow-empty", "-m", "chore: empty"]);
  const { result, error } = await call(fx, "GitShow");
  expect(error).toBeUndefined();
  expect((result?.data as { diff_ref: string }).diff_ref).toBe("");
});
