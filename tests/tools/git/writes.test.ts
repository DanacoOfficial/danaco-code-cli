// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy operacji zapisu podsystemu git: gałęzie i rewizja pod polityką zapisów.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FOOTER, commit, createBranch, listBranches, switchBranch } from "../../../src/tools/git/index.ts";
import { call, expectError, git, makeFixture, write } from "./helpers.ts";
import type { Fixture } from "./helpers.ts";

/** Repozytorium i kontekst bieżącego testu. */
let fx: Fixture;
beforeEach(() => {
  fx = makeFixture();
});
afterEach(() => fx.cleanup());

/** Zwraca komunikat ostatniej rewizji repozytorium testu. */
function lastMessage(): string {
  return git(fx.root, ["log", "-1", "--format=%B"]);
}

test("listBranches: the single branch is current with its last subject and an upstream is reported after push", () => {
  return (async () => {
    const branches = await listBranches(fx.runner, fx.root);
    expect(branches.map((b) => [b.name, b.current])).toEqual([["work", true]]);
    expect(branches[0]?.subject).toBe("feat(core): initial");
    const remote = join(fx.base, "remote.git");
    mkdirSync(remote);
    git(remote, ["init", "-q", "--bare", "-b", "work"]);
    git(fx.root, ["remote", "add", "origin", remote]);
    git(fx.root, ["push", "-q", "-u", "origin", "work"]);
    expect((await listBranches(fx.runner, fx.root))[0]?.upstream).toBe("origin/work");
  })();
});

test("createBranch and switchBranch: create without switching keeps the current branch, switch changes it and create with switch moves at once", async () => {
  const result = await createBranch(fx.runner, fx.root, "feat/new");
  expect([result.name, result.current]).toEqual(["feat/new", "work"]);
  expect((await switchBranch(fx.runner, fx.root, "feat/new")).current).toBe("feat/new");
  const created = await createBranch(fx.runner, fx.root, "feat/third", "work", true);
  expect(created.current).toBe("feat/third");
  expect(new Set((await listBranches(fx.runner, fx.root)).map((b) => b.name))).toEqual(new Set(["work", "feat/new", "feat/third"]));
});

test("branch errors: an existing name, a name with a space, an option-like start point and an absent branch are rejected", async () => {
  await expectError(createBranch(fx.runner, fx.root, "work"), "invalid_argument");
  await expectError(createBranch(fx.runner, fx.root, "bad name"), "invalid_argument");
  await expectError(createBranch(fx.runner, fx.root, "x", "-bad"), "invalid_argument");
  await expectError(switchBranch(fx.runner, fx.root, "absent"), "invalid_argument");
});

test("commit: only the selected files are committed, the footer is appended and other changes stay in the worktree", async () => {
  write(fx.root, "a.txt", "one\nchanged\n");
  write(fx.root, "src/b.py", "print(2)\n");
  write(fx.root, "new.txt", "n\n");
  const result = await commit(fx.runner, fx.root, "fix(core): selected", ["a.txt", "new.txt"], false);
  expect([result.branch, result.file_count, result.subject]).toEqual(["work", 2, "fix(core): selected"]);
  expect(result.short.length).toBe(9);
  expect(lastMessage()).toContain(FOOTER);
  expect(result.patch).toContain("+changed");
  expect(result.stat).toContain("2 files changed");
  expect(git(fx.root, ["status", "--porcelain"]).trim()).toBe("M src/b.py");
});

test("commit: previously staged changes outside the selection remain staged after the commit", async () => {
  write(fx.root, "src/b.py", "print(2)\n");
  git(fx.root, ["add", "src/b.py"]);
  write(fx.root, "a.txt", "one\nchanged\n");
  await commit(fx.runner, fx.root, "fix(core): only a", ["a.txt"], false);
  expect(git(fx.root, ["status", "--porcelain"]).trim()).toBe("M  src/b.py");
});

test("commit: a deleted file and all=true with new directories are committed and leave a clean worktree", async () => {
  unlinkSync(join(fx.root, "a.txt"));
  const removed = await commit(fx.runner, fx.root, "fix(core): remove a", ["a.txt"], false);
  expect(removed.file_count).toBe(1);
  expect(git(fx.root, ["ls-files"]).split(/\s+/).filter(Boolean)).toEqual(["src/b.py"]);
  write(fx.root, "a.txt", "x\n");
  write(fx.root, "dir/new.txt", "n\n");
  const all = await commit(fx.runner, fx.root, "feat(core): everything", undefined, true);
  expect(all.file_count).toBe(2);
  expect(git(fx.root, ["status", "--porcelain"]).trim()).toBe("");
});

test("commit: an existing footer is not duplicated", async () => {
  write(fx.root, "a.txt", "x\n");
  await commit(fx.runner, fx.root, "fix(core): x\n\nRefs: E3\n" + FOOTER, ["a.txt"], false);
  expect(lastMessage().split("Co-Authored-By").length - 1).toBe(1);
});

test("commit: neither, both or an empty files list is invalid_argument and no changes is no_match", async () => {
  for (const [files, everything] of [[undefined, false], [["a.txt"], true], [[], false]] as [string[] | undefined, boolean][])
    await expectError(commit(fx.runner, fx.root, "fix(core): x", files, everything), "invalid_argument");
  await expectError(commit(fx.runner, fx.root, "fix(core): none", ["a.txt"], false), "no_match");
  await expectError(commit(fx.runner, fx.root, "fix(core): none", undefined, true), "no_match");
});

test("commit: a bad message or a protected branch leaves the index untouched and is refused before staging", async () => {
  write(fx.root, "a.txt", "x\n");
  await expectError(commit(fx.runner, fx.root, "bez konwencji", ["a.txt"], false), "invalid_argument");
  expect(git(fx.root, ["diff", "--cached", "--name-only"]).trim()).toBe("");
  git(fx.root, ["switch", "-q", "-c", "main"]);
  await expectError(commit(fx.runner, fx.root, "fix(core): x", ["a.txt"], false), "permission");
  expect(git(fx.root, ["diff", "--cached", "--name-only"]).trim()).toBe("");
});

test("commit: sensitive files are refused for explicit lists and for all=true, restoring the index", async () => {
  write(fx.root, ".env", "TOKEN=1\n");
  const error = await expectError(commit(fx.runner, fx.root, "fix(core): x", [".env"], false));
  expect(["permission", "protected_path"]).toContain(error.code);
  write(fx.root, "deploy.p12", "binary\n");
  await expectError(commit(fx.runner, fx.root, "fix(core): x", undefined, true), "permission");
  expect(git(fx.root, ["diff", "--cached", "--name-only"]).trim()).toBe("");
});

test("commit: a file outside the repository is invalid_argument", async () => {
  await expectError(commit(fx.runner, fx.root, "fix(core): x", ["../outside.txt"], false), "invalid_argument");
});

test("commit: a failing pre-commit hook is not bypassed and HEAD stays unchanged", async () => {
  const hook = write(fx.root, ".git/hooks/pre-commit", "#!/bin/sh\necho blocked >&2\nexit 1\n");
  chmodSync(hook, 0o755);
  write(fx.root, "a.txt", "x\n");
  const before = git(fx.root, ["rev-parse", "HEAD"]);
  const error = await expectError(commit(fx.runner, fx.root, "fix(core): x", ["a.txt"], false), "invalid_argument");
  expect(error.message).toContain("blocked");
  expect(git(fx.root, ["rev-parse", "HEAD"])).toBe(before);
});

test("commit: detached HEAD, a rebase in progress and unmerged conflicts are refused with permission", async () => {
  write(fx.root, "a.txt", "x\n");
  writeFileSync(join(fx.root, ".git", "REVERT_HEAD"), git(fx.root, ["rev-parse", "HEAD"]));
  const revert = await expectError(commit(fx.runner, fx.root, "fix(core): x", ["a.txt"], false), "permission");
  expect(revert.message).toContain("revert");
  unlinkSync(join(fx.root, ".git", "REVERT_HEAD"));
  git(fx.root, ["checkout", "-q", "--detach"]);
  const before = git(fx.root, ["rev-parse", "HEAD"]);
  const detached = await expectError(commit(fx.runner, fx.root, "fix(core): detached", ["a.txt"], false), "permission");
  expect(detached.hint).toContain("GitBranch");
  expect(git(fx.root, ["rev-parse", "HEAD"])).toBe(before);
  git(fx.root, ["checkout", "-q", "-f", "work"]);
  git(fx.root, ["switch", "-q", "-c", "other"]);
  write(fx.root, "a.txt", "other\ntwo\n");
  git(fx.root, ["commit", "-q", "-am", "feat(core): other"]);
  git(fx.root, ["switch", "-q", "work"]);
  write(fx.root, "a.txt", "mine\ntwo\n");
  git(fx.root, ["commit", "-q", "-am", "feat(core): mine"]);
  git(fx.root, ["merge", "other"], false);
  const conflict = await expectError(commit(fx.runner, fx.root, "feat(core): merge", undefined, true), "permission");
  expect(conflict.message).toContain("unmerged");
  expect(readFileSync(join(fx.root, "a.txt"), "utf8")).toContain("<<<<<<<");
  expect(git(fx.root, ["rev-list", "--count", "HEAD"]).trim()).toBe("2");
});

test("GitCommit tool: a directory containing a sensitive file, an uppercase sensitive name with all=true and a protected path are refused with the index restored", async () => {
  write(fx.root, "cfg/id_rsa", "klucz\n");
  write(fx.root, "cfg/ok.txt", "ok\n");
  const before = git(fx.root, ["write-tree"]).trim();
  expect((await call(fx, "GitCommit", { message: "feat(core): katalog", files: ["cfg"] })).error?.code).toBe("permission");
  expect(git(fx.root, ["write-tree"]).trim()).toBe(before);
  write(fx.root, "KEY.PEM", "klucz\n");
  expect((await call(fx, "GitCommit", { message: "feat(core): wszystko", all: true })).error?.code).toBe("permission");
  write(fx.root, "restricted/data.txt", "x\n");
  fx.env["DANACO_TOOLS_GIT_PROTECTED_PATHS"] = join(fx.root, "restricted");
  unlinkSync(join(fx.root, "KEY.PEM"));
  unlinkSync(join(fx.root, "cfg/id_rsa"));
  expect((await call(fx, "GitCommit", { message: "feat(core): wszystko", all: true })).error?.code).toBe("permission");
  expect(git(fx.root, ["rev-list", "--count", "HEAD"]).trim()).toBe("1");
});

test("GitCommit tool: a hung hook hits the timeout, the process group is killed, index.lock is removed and the index is restored", async () => {
  const hook = join(fx.root, ".git", "hooks", "pre-commit");
  const pidfile = join(fx.base, "hook.pid");
  writeFileSync(hook, "#!/bin/sh\necho $$ > '" + pidfile + "'\nexec sleep 60\n");
  chmodSync(hook, 0o755);
  write(fx.root, "c.txt", "c\n");
  const before = git(fx.root, ["write-tree"]).trim();
  fx.env["DANACO_TOOLS_GIT_TIMEOUT_S"] = "1";
  const outcome = await call(fx, "GitCommit", { message: "feat(core): zawieszony", files: ["c.txt"] });
  expect(outcome.error?.code).toBe("timeout");
  expect(existsSync(join(fx.root, ".git", "index.lock"))).toBe(false);
  expect(git(fx.root, ["write-tree"]).trim()).toBe(before);
  const pid = Number(readFileSync(pidfile, "utf8").trim());
  const deadline = Date.now() + 5000;
  let alive = true;
  while (alive && Date.now() < deadline) {
    try {
      process.kill(pid, 0);
      await new Promise((resolve) => setTimeout(resolve, 50));
    } catch {
      alive = false;
    }
  }
  expect(alive).toBe(false);
}, 20000);
