// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy bezpieczeństwa podsystemu git: filtry, haki, ścieżki chronione i postać rewizji.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ToolResult } from "../../../src/tools/tool.ts";
import { GitRunner, readGitSettings, show } from "../../../src/tools/git/index.ts";
import { systemClock } from "../../../src/shared/index.ts";
import { call, git, makeFixture, write } from "./helpers.ts";
import type { Fixture } from "./helpers.ts";

/** Wartość udająca poświadczenie; nie może pojawić się w żadnym wyniku. */
const SECRET = "TAJNA-WARTOSC-7f3a9c";
/** Repozytorium i kontekst bieżącego testu. */
let fx: Fixture;
beforeEach(() => {
  fx = makeFixture();
  write(fx.root, "cfg/secret.txt", "klucz=" + SECRET + "\n");
  git(fx.root, ["add", "--all"]);
  git(fx.root, ["commit", "-q", "-m", "chore(core): add cfg"]);
  fx.env["DANACO_TOOLS_GIT_PROTECTED_PATHS"] = join(fx.root, "cfg");
});
afterEach(() => fx.cleanup());

/** Sprawdza, że wynik ani błąd narzędzia nie zawiera wartości poświadczenia. */
function assertNoSecret(outcome: { result?: ToolResult; error?: Error }): void {
  expect(outcome.result?.text ?? "").not.toContain(SECRET);
  expect(outcome.error?.message ?? "").not.toContain(SECRET);
  expect(JSON.stringify(outcome.result?.view ?? {})).not.toContain(SECRET);
  const ref = (outcome.result?.data as { diff_ref?: string } | undefined)?.diff_ref;
  if (ref) expect(readFileSync(ref, "utf8")).not.toContain(SECRET);
}

test("GitShow: a blob revision given as path form or as its hash is rejected without revealing the content", async () => {
  for (const rev of ["HEAD:cfg/secret.txt", git(fx.root, ["rev-parse", "HEAD:cfg/secret.txt"]).trim()]) {
    const outcome = await call(fx, "GitShow", { rev });
    expect(outcome.error?.code).toBe("invalid_argument");
    assertNoSecret(outcome);
  }
});

test("GitDiff: a diff between two blobs is rejected without revealing the content", async () => {
  const outcome = await call(fx, "GitDiff", { base: "HEAD:a.txt", target: "HEAD:cfg/secret.txt" });
  expect(outcome.error?.code).toBe("invalid_argument");
  assertNoSecret(outcome);
});

test("GitDiff: worktree, stat and staged diffs hide protected files while showing the rest", async () => {
  write(fx.root, "cfg/secret.txt", "klucz=" + SECRET + "-nowa\n");
  write(fx.root, "a.txt", "one\nzmiana\n");
  const worktree = await call(fx, "GitDiff");
  expect(worktree.error).toBeUndefined();
  expect(worktree.result?.text).toContain("zmiana");
  expect((worktree.result?.data as { hidden_by_policy: number }).hidden_by_policy).toBe(1);
  assertNoSecret(worktree);
  expect((await call(fx, "GitDiff", { stat: true })).result?.text).not.toContain("cfg/secret.txt");
  git(fx.root, ["add", "--all"]);
  const staged = await call(fx, "GitDiff", { staged: true });
  expect(staged.result?.text).toContain("zmiana");
  assertNoSecret(staged);
});

test("GitDiff range and GitShow hide protected files in patch, numstat and the stored diff file", async () => {
  const first = git(fx.root, ["rev-parse", "HEAD~1"]).trim();
  assertNoSecret(await call(fx, "GitDiff", { base: first, target: "HEAD" }));
  const shown = await call(fx, "GitShow");
  expect(shown.error).toBeUndefined();
  assertNoSecret(shown);
  const guarded = new GitRunner(readGitSettings(fx.env), systemClock, fx.env);
  const data = await show(guarded, fx.root, { context: 3 });
  expect(data.files.map((item) => item.path)).toEqual([]);
  expect(data.patch).not.toContain(SECRET);
  expect(data.hidden_by_policy).toBe(1);
});

test("GitCommit: the result of a commit next to protected files never contains protected content", async () => {
  write(fx.root, "a.txt", "one\nkolejna\n");
  const outcome = await call(fx, "GitCommit", { message: "fix(core): zmiana", files: ["a.txt"] });
  expect(outcome.error).toBeUndefined();
  assertNoSecret(outcome);
});

test("GitCommit: a failing preview directory does not turn a successful commit into an error", async () => {
  write(fx.root, "a.txt", "one\nnowa\n");
  write(fx.root, "blocker", "x\n");
  fx.env["DANACO_TOOLS_GIT_PREVIEW_DIR"] = "../repo/blocker/sub";
  const outcome = await call(fx, "GitCommit", { message: "fix(core): podglad", files: ["a.txt"] });
  expect(outcome.error).toBeUndefined();
  expect((outcome.result?.data as { diff_ref: string }).diff_ref).toBe("");
  expect(git(fx.root, ["rev-list", "--count", "HEAD"]).trim()).toBe("3");
});
