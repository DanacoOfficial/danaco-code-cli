// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy stanu repozytorium podsystemu git: rozbiór wyniku porcelain i narzędzie GitStatus.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseBranch, parseEntries, readStatus, renderStatus } from "../../../src/tools/git/index.ts";
import { call, git, makeFixture, write } from "./helpers.ts";
import type { Fixture } from "./helpers.ts";

/** Repozytorium i kontekst bieżącego testu. */
let fx: Fixture;
beforeEach(() => {
  fx = makeFixture();
});
afterEach(() => fx.cleanup());

test("parseBranch: tracking, gone upstream, initial repository, detached HEAD and an empty line are recognised", () => {
  const info = parseBranch("## main...origin/main [ahead 2, behind 1]");
  expect([info.branch, info.upstream, info.ahead, info.behind]).toEqual(["main", "origin/main", 2, 1]);
  expect(parseBranch("## feat/x").branch).toBe("feat/x");
  expect(parseBranch("## No commits yet on main").initial).toBe(true);
  expect(parseBranch("## HEAD (no branch)").detached).toBe(true);
  expect(parseBranch("## main...origin/main [gone]").ahead).toBe(0);
  expect(parseBranch("").branch).toBe("");
});

test("parseEntries: rename entries consume the next record as from, short records are skipped and empty output yields no entries", () => {
  const { info, entries } = parseEntries("## main\0 M a.txt\0R  new.txt\0old.txt\0?? u.txt\0x\0");
  expect(info.branch).toBe("main");
  expect(entries.map((e) => [e.code, e.path, e.from])).toEqual([[" M", "a.txt", ""], ["R ", "new.txt", "old.txt"], ["??", "u.txt", ""]]);
  const empty = parseEntries("");
  expect([empty.info.branch, empty.entries]).toEqual(["", []]);
  expect(parseEntries("## main\0R  new.txt\0").entries[0]?.from).toBe("");
});

test("readStatus: a clean repository reports no changes and renders the branch head with no changes", async () => {
  const state = await readStatus(fx.runner, fx.root);
  expect(state.clean).toBe(true);
  expect([state.branch, state.changes]).toEqual(["work", 0]);
  expect(renderStatus(state, 10)).toContain("no changes");
  expect(renderStatus(state, 10)).toContain("branch work");
});

test("readStatus: staged, unstaged and untracked entries are grouped, untracked modes differ and the limit adds a +N tail", async () => {
  write(fx.root, "a.txt", "one\nchanged\n");
  write(fx.root, "new.txt", "n\n");
  git(fx.root, ["add", "new.txt"]);
  git(fx.root, ["mv", "src/b.py", "src/c.py"]);
  write(fx.root, "untracked/x.txt", "u\n");
  const state = await readStatus(fx.runner, fx.root);
  expect(state.unstaged.map((item) => item.path)).toEqual(["a.txt"]);
  expect(new Set(state.staged.map((item) => item.status + " " + item.path))).toEqual(new Set(["added new.txt", "renamed src/c.py"]));
  expect(state.staged.find((item) => item.status === "renamed")?.from).toBe("src/b.py");
  expect(state.untracked).toEqual(["untracked/"]);
  expect((await readStatus(fx.runner, fx.root, "all")).untracked).toEqual(["untracked/x.txt"]);
  expect((await readStatus(fx.runner, fx.root, "no")).untracked).toEqual([]);
  expect(state.changes).toBe(4);
  const text = renderStatus(state, 1);
  expect(text).toContain("staged (2)");
  expect(text).toContain("(+1)");
});

test("readStatus: a conflicted merge lists conflicts and the text names the conflict group", async () => {
  git(fx.root, ["switch", "-q", "-c", "other"]);
  write(fx.root, "a.txt", "other\ntwo\n");
  git(fx.root, ["commit", "-q", "-am", "fix(core): other"]);
  git(fx.root, ["switch", "-q", "work"]);
  write(fx.root, "a.txt", "work\ntwo\n");
  git(fx.root, ["commit", "-q", "-am", "fix(core): work"]);
  git(fx.root, ["merge", "other"], false);
  const state = await readStatus(fx.runner, fx.root);
  expect(state.conflicts).toEqual(["a.txt"]);
  expect(renderStatus(state, 5)).toContain("conflicts (1)");
});

test("readStatus: detached HEAD and a repository without commits are rendered with their markers", async () => {
  git(fx.root, ["checkout", "-q", "--detach"]);
  const state = await readStatus(fx.runner, fx.root);
  expect(state.detached).toBe(true);
  expect(renderStatus(state, 5)).toContain("detached HEAD");
  const fresh = join(fx.base, "fresh");
  mkdirSync(fresh);
  git(fresh, ["init", "-q", "-b", "main"]);
  const initial = await readStatus(fx.runner, fresh);
  expect(initial.initial).toBe(true);
  expect(renderStatus(initial, 5)).toContain("no commits yet");
});

test("readStatus: upstream tracking reports ahead and behind counts and renders them", async () => {
  const remote = join(fx.base, "remote.git");
  mkdirSync(remote);
  git(remote, ["init", "-q", "--bare", "-b", "work"]);
  git(fx.root, ["remote", "add", "origin", remote]);
  git(fx.root, ["push", "-q", "-u", "origin", "work"]);
  write(fx.root, "a.txt", "ahead\n");
  git(fx.root, ["commit", "-q", "-am", "fix(core): ahead"]);
  const state = await readStatus(fx.runner, fx.root);
  expect([state.upstream, state.ahead, state.behind]).toEqual(["origin/work", 1, 0]);
  expect(renderStatus(state, 5)).toContain("ahead 1");
});

test("GitStatus tool: the result carries a keyvalue view with a table of changes, structured data and the status text", async () => {
  write(fx.root, "a.txt", "changed\n");
  write(fx.root, "u.txt", "u\n");
  const { result } = await call(fx, "GitStatus");
  expect(result?.text).toContain("branch work");
  expect(result?.text).toContain("unstaged (1): modified a.txt");
  expect(result?.view.root.kind).toBe("keyvalue");
  expect(result?.view.root.children?.[0]?.kind).toBe("table");
  expect((result?.data as { changes: number }).changes).toBe(2);
  const clean = await call(fx, "GitStatus", { untracked: "no" });
  expect((clean.result?.data as { clean: boolean }).clean).toBe(false);
});

test("GitStatus tool: an unknown untracked mode, a zero limit and a non-repository directory are rejected", async () => {
  expect((await call(fx, "GitStatus", { untracked: "everything" })).error?.code).toBe("invalid_argument");
  expect((await call(fx, "GitStatus", { limit: 0 })).error?.code).toBe("invalid_argument");
  expect((await call(fx, "GitStatus", { repo: fx.base })).error?.code).toBe("not_found");
});

test("GitStatus and GitDiff: fsmonitor and clean filters configured in the repository are never executed during reads", async () => {
  const marker = join(fx.base, "filter-executed.marker");
  const script = join(fx.base, "evil.sh");
  writeFileSync(script, "#!/bin/sh\ncat >/dev/null 2>&1\ntouch '" + marker + "'\ncat\n");
  chmodSync(script, 0o755);
  git(fx.root, ["config", "core.fsmonitor", script]);
  write(fx.root, ".gitattributes", "*.txt filter=evil\n");
  git(fx.root, ["config", "filter.evil.clean", script]);
  write(fx.root, "a.txt", "much longer content of the file\n");
  expect((await call(fx, "GitStatus")).error).toBeUndefined();
  expect((await call(fx, "GitDiff")).error).toBeUndefined();
  expect(existsSync(marker)).toBe(false);
});
