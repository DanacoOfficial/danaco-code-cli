// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy warstwy wywołań git, ustawień, kontroli ścieżek i maskowania poświadczeń
// na środowisku przekazanym jawnie.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, writeFileSync, chmodSync } from "node:fs";
import { join } from "node:path";
import { systemClock } from "../../../src/shared/index.ts";
import { GitRunner, canonical, checkPath, commandAllowed, findExecutable, isProtected, mask, maskResult, maskValue, readGitSettings } from "../../../src/tools/git/index.ts";
import { call, expectError, makeFixture, write } from "./helpers.ts";
import type { Fixture } from "./helpers.ts";

/** Repozytorium i kontekst bieżącego testu. */
let fx: Fixture;
beforeEach(() => {
  fx = makeFixture();
});
afterEach(() => fx.cleanup());

test("settings: every TOOLS_GIT variable has the default of the original and the environment overrides it", () => {
  const defaults = readGitSettings({});
  expect(defaults.timeoutS).toBe(30);
  expect(defaults.protectedBranches).toEqual(["main", "master", "release/*"]);
  expect(defaults.conventionalCommits).toBe(true);
  expect([defaults.statusLimitDefault, defaults.statusLimitMax, defaults.logMaxCountDefault, defaults.logMaxCountMax, defaults.logSkipMax]).toEqual([200, 5000, 30, 500, 1000000]);
  expect([defaults.contextDefault, defaults.contextMax, defaults.messageMaxChars, defaults.errorMessageMaxChars, defaults.resultMaxChars]).toEqual([3, 200, 20000, 600, 10000]);
  expect([defaults.headerPreviewChars, defaults.blockedFilesShown, defaults.shortHashChars, defaults.killGraceMs]).toEqual([80, 5, 9, 2000]);
  const custom = readGitSettings({ DANACO_TOOLS_GIT_TIMEOUT_S: "5", DANACO_TOOLS_GIT_PROTECTED_BRANCHES: "prod", DANACO_TOOLS_GIT_CONVENTIONAL_COMMITS: "0", DANACO_TOOLS_FILES_PATHS_PROTECTED: "/a:/b", DANACO_TOOLS_GIT_PROTECTED_PATHS: "/c" });
  expect(custom.timeoutS).toBe(5);
  expect(custom.protectedBranches).toEqual(["prod"]);
  expect(custom.conventionalCommits).toBe(false);
  expect(custom.protectedPaths).toEqual(["/a", "/b", "/c"]);
  expect(readGitSettings({ DANACO_TOOLS_GIT_TIMEOUT_S: "0" }).timeoutS).toBe(1);
});

test("command: read-only invocations disable fsmonitor, hooks and untracked cache while writes keep hooks enabled", () => {
  const read = fx.runner.command(["status"], true, ["filter.evil.clean="]);
  expect(read).toContain("core.hooksPath=/dev/null");
  expect(read).toContain("core.fsmonitor=false");
  expect(read).toContain("filter.evil.clean=");
  expect(fx.runner.command(["status"], false)).not.toContain("core.hooksPath=/dev/null");
  const env = fx.runner.environment(true);
  expect([env["GIT_TERMINAL_PROMPT"], env["GIT_OPTIONAL_LOCKS"], env["GIT_EDITOR"], env["GIT_CONFIG_NOSYSTEM"], env["LC_ALL"]]).toEqual(["0", "0", "true", "1", "C.UTF-8"]);
  expect(fx.runner.environment(false)["GIT_OPTIONAL_LOCKS"]).toBeUndefined();
});

test("filterOverrides: clean, smudge, process and required of every configured filter are neutralised for reads", async () => {
  git(fx.root, ["config", "filter.evil.clean", "cat"]);
  git(fx.root, ["config", "filter.evil.required", "true"]);
  const overrides = await fx.runner.filterOverrides(fx.root);
  expect(overrides).toContain("filter.evil.clean=");
  expect(overrides).toContain("filter.evil.required=false");
});

test("run: a failing command raises invalid_argument with a masked and truncated message while allowFailure returns stdout", async () => {
  const error = await expectError(fx.runner.run(fx.root, ["rev-parse", "--verify", "nie-ma-takiej"]), "invalid_argument");
  expect(error.message.length).toBeLessThanOrEqual(600);
  expect(await fx.runner.run(fx.root, ["rev-parse", "--verify", "nie-ma-takiej"], { allowFailure: true })).toBe("");
});

test("run: a missing git executable yields not_found and a hung command yields timeout after killing the process group", async () => {
  const missing = new GitRunner(fx.settings, systemClock, fx.env, "/nonexistent/danaco-git");
  await expectError(missing.run(fx.root, ["status"]), "not_found");
  const slow = new GitRunner(readGitSettings({ ...fx.env, DANACO_TOOLS_GIT_TIMEOUT_S: "1" }), systemClock, fx.env);
  const script = join(fx.base, "slow-git");
  writeFileSync(script, "#!/bin/sh\nsleep 30\n");
  chmodSync(script, 0o755);
  const hung = new GitRunner(readGitSettings({ ...fx.env, DANACO_TOOLS_GIT_TIMEOUT_S: "1" }), systemClock, fx.env, script);
  const error = await expectError(hung.run(fx.root, ["status"], { readonly: false }), "timeout");
  expect(error.message).toContain("1 s");
  expect(slow.settings.timeoutS).toBe(1);
}, 15000);

test("resolve: a subdirectory or a file inside the repository resolves to the root and the default is the working directory", async () => {
  expect(await fx.runner.resolve(join(fx.root, "src"), fx.root)).toBe(fx.root);
  expect(await fx.runner.resolve(join(fx.root, "src", "b.py"), fx.root)).toBe(fx.root);
  expect(await fx.runner.resolve(undefined, fx.root)).toBe(fx.root);
});

test("resolve: a plain directory, a missing directory and a protected path are rejected with not_found or protected_path", async () => {
  const outside = join(fx.base, "plain");
  mkdirSync(outside);
  const notRepo = await expectError(fx.runner.resolve(outside, fx.root), "not_found");
  expect(notRepo.hint).toContain("repo");
  await expectError(fx.runner.resolve(join(outside, "missing", "file.txt"), fx.root), "not_found");
  const guarded = new GitRunner(readGitSettings({ ...fx.env, DANACO_TOOLS_GIT_PROTECTED_PATHS: fx.root }), systemClock, fx.env);
  await expectError(guarded.resolve(fx.root, fx.root), "protected_path");
  const guardedRoot = new GitRunner(readGitSettings({ ...fx.env, DANACO_TOOLS_GIT_PROTECTED_PATHS: fx.base }), systemClock, fx.env);
  await expectError(guardedRoot.resolve(join(fx.root, "src"), fx.root), "protected_path");
});

test("relativePaths: paths become relative to the root, paths outside are invalid_argument and protected ones are protected_path", () => {
  expect(fx.runner.relativePaths(fx.root, ["a.txt", join(fx.root, "src/b.py")])).toEqual(["a.txt", "src/b.py"]);
  expect(fx.runner.relativePaths(fx.root, undefined)).toEqual([]);
  expect(() => fx.runner.relativePaths(fx.root, ["../outside.txt"])).toThrow("outside the repository");
  const guarded = new GitRunner(readGitSettings({ ...fx.env, DANACO_TOOLS_GIT_PROTECTED_PATHS: join(fx.root, "a.txt") }), systemClock, fx.env);
  expect(() => guarded.relativePaths(fx.root, ["a.txt"])).toThrow("protected");
});

test("revision: plain revisions and ranges pass while options, whitespace, shell characters and colon forms are rejected", () => {
  for (const good of ["HEAD", "HEAD~1", "main..work", "v1.0", "abc123", "HEAD@{1}", "origin/main"]) expect(fx.runner.revision(good)).toBe(good);
  for (const bad of ["", "--output=x", "-p", "a b", "a;b", "$(x)", "a\nb", "HEAD:a.txt", ":/tekst", "HEAD^{/a:b}"]) expect(() => fx.runner.revision(bad)).toThrow("disallowed revision");
});

test("commitOf: a blob or tree object is rejected and a missing name is invalid_argument", async () => {
  expect((await fx.runner.commitOf(fx.root, "HEAD")).length).toBe(40);
  const blob = git(fx.root, ["rev-parse", "HEAD:a.txt"]).trim();
  await expectError(fx.runner.commitOf(fx.root, blob), "invalid_argument");
  await expectError(fx.runner.commitOf(fx.root, "nie-ma-takiej"), "invalid_argument");
});

test("branchName: valid names pass check-ref-format while empty, dash-prefixed, double-dot, spaced and .lock names fail", async () => {
  expect(await fx.runner.branchName(fx.root, "feat/x")).toBe("feat/x");
  for (const bad of ["", "-x", "a..b", "a b", "x.lock"]) await expectError(fx.runner.branchName(fx.root, bad), "invalid_argument");
});

test("branch helpers: currentBranch, headBranch, gitDirectory and operationInProgress report the repository state", async () => {
  expect(await fx.runner.currentBranch(fx.root)).toBe("work");
  expect(await fx.runner.headBranch(fx.root)).toBe("work");
  expect(await fx.runner.gitDirectory(fx.root)).toBe(join(fx.root, ".git"));
  expect(await fx.runner.operationInProgress(fx.root)).toBe("");
  writeFileSync(join(fx.root, ".git", "CHERRY_PICK_HEAD"), git(fx.root, ["rev-parse", "HEAD"]));
  expect(await fx.runner.operationInProgress(fx.root)).toBe("cherry-pick");
  git(fx.root, ["checkout", "-q", "--detach"]);
  expect(await fx.runner.headBranch(fx.root)).toBe("");
  expect(await fx.runner.currentBranch(fx.root)).toBe("HEAD");
});

test("protectedPathspecs: protected files are turned into exclude pathspecs and counted", async () => {
  write(fx.root, "cfg/secret.txt", "x\n");
  git(fx.root, ["add", "--all"]);
  git(fx.root, ["commit", "-q", "-m", "chore(core): cfg"]);
  const guarded = new GitRunner(readGitSettings({ ...fx.env, DANACO_TOOLS_GIT_PROTECTED_PATHS: join(fx.root, "cfg") }), systemClock, fx.env);
  const result = await guarded.protectedPathspecs(fx.root, ["show", "--format=", "HEAD"]);
  expect(result).toEqual({ excluded: [":(exclude,literal)cfg/secret.txt"], hidden: 1 });
});

test("guard: canonical rejects empty or NUL paths, expands relative paths and protected rules cover roots, segments, env files and system trees", () => {
  expect(() => canonical("", fx.root, "")).toThrow();
  expect(() => canonical("a\0b", fx.root, "")).toThrow();
  expect(canonical("src/../a.txt", fx.root, "").lexical).toBe(join(fx.root, "a.txt"));
  const settings = readGitSettings({ DANACO_TOOLS_GIT_PROTECTED_PATHS: join(fx.root, "cfg") });
  expect(isProtected(join(fx.root, "cfg", "x"), fx.root, settings)).toBe(true);
  expect(isProtected(join(fx.root, "a.txt"), fx.root, settings)).toBe(false);
  expect(isProtected("/home/u/.ssh/id_rsa", fx.root, settings)).toBe(true);
  expect(isProtected("/home/u/.gnupg/x", fx.root, settings)).toBe(true);
  expect(isProtected(join(fx.root, ".env"), fx.root, settings)).toBe(true);
  expect(isProtected(join(fx.root, ".env.production"), fx.root, settings)).toBe(true);
  expect(isProtected(join(fx.root, ".env.example"), fx.root, settings)).toBe(false);
  expect(isProtected("/root/x", fx.root, settings)).toBe(true);
  expect(isProtected("/etc/shadow", fx.root, settings)).toBe(true);
  expect(isProtected("/etc/shadow-", fx.root, settings)).toBe(true);
  expect(checkPath("read", "a.txt", fx.root, settings)).toBe(join(fx.root, "a.txt"));
  expect(() => checkPath("read", "cfg/x", fx.root, settings, "GitDiff")).toThrow("protected");
});

test("guard: mask replaces private key blocks, bearer tokens, URL passwords, CLI secrets and name=value credentials but keeps paths", () => {
  expect(mask("-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----")).toBe("[MASKED]");
  expect(mask("Authorization: Bearer abcdefghijklmnop")).toBe("Authorization: [MASKED]");
  expect(mask("https://user:pa55word@example.org/x")).toBe("https://user:[MASKED]@example.org/x");
  expect(mask("API_TOKEN=abcdefgh1234")).toBe("API_TOKEN=[MASKED]");
  expect(mask("TOKEN_FILE=/etc/danaco/secrets/x")).toBe("TOKEN_FILE=/etc/danaco/secrets/x");
  expect(mask("--password=hunter2hunter2")).toBe("--password=[MASKED]");
  expect(mask("ghp_abcdefghijklmnopqrstuvwxyz0123")).toBe("[MASKED]");
  expect(mask("")).toBe("");
});

test("GitStatus through the registry: a protected repo path is reported as protected_path", async () => {
  const guarded = makeFixture({ DANACO_TOOLS_GIT_PROTECTED_PATHS: "" });
  try {
    guarded.env["DANACO_TOOLS_GIT_PROTECTED_PATHS"] = guarded.root;
    const outcome = await call(guarded, "GitStatus");
    expect(outcome.error?.code).toBe("protected_path");
  } finally {
    guarded.cleanup();
  }
});

/** Uruchamia git w katalogu repozytorium testu i zwraca stdout. */
function git(root: string, args: string[]): string {
  return Bun.spawnSync(["git", "-C", root, ...args], { env: { ...fx.env } as Record<string, string> }).stdout.toString();
}

test("environment: the git process receives only the allow-listed host variables of the injected environment and never credential names", () => {
  const runner = new GitRunner(fx.settings, systemClock, { PATH: "/usr/bin:/bin", HOME: "/home/u", LC_TIME: "pl_PL.UTF-8", GIT_DIR: "/x", DANACO_TOOLS_GIT_TIMEOUT_S: "5", API_TOKEN: "abc", LC_AUTH: "x", EDITOR: "vi" });
  const env = runner.environment(false);
  expect(Object.keys(env).sort()).toEqual(["GIT_EDITOR", "GIT_PAGER", "GIT_TERMINAL_PROMPT", "HOME", "LC_ALL", "LC_TIME", "PATH"]);
  expect(env["HOME"]).toBe("/home/u");
  expect(commandAllowed("TMPDIR")).toBe(true);
  expect(commandAllowed("SSH_AUTH_SOCK")).toBe(false);
});

test("executable: git is looked up in the PATH of the injected environment and falls back to /usr/bin/git", () => {
  const bin = join(fx.base, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "git"), "#!/bin/sh\nexit 0\n");
  chmodSync(join(bin, "git"), 0o755);
  expect(findExecutable({ PATH: "/nonexistent-danaco::" + bin + ":/usr/bin" })).toBe(join(bin, "git"));
  expect(findExecutable({ PATH: "/nonexistent-danaco" })).toBe("/usr/bin/git");
  expect(findExecutable({})).toBe("/usr/bin/git");
  expect(new GitRunner(fx.settings, systemClock, { PATH: bin }).command(["status"], false)[0]).toBe(join(bin, "git"));
});

test("guard: the tilde expands to HOME of the injected environment and stays literal when HOME is absent", () => {
  expect(canonical("~/x", fx.root, "/home/u").lexical).toBe("/home/u/x");
  expect(canonical("~", fx.root, "/home/u/").lexical).toBe("/home/u");
  expect(canonical("~/x", fx.root, "").lexical).toBe(join(fx.root, "~", "x"));
  const settings = readGitSettings({ HOME: fx.base, DANACO_TOOLS_GIT_PROTECTED_PATHS: "~/repo/cfg" });
  expect(settings.home).toBe(fx.base);
  expect(isProtected(join(fx.root, "cfg", "x"), fx.root, settings)).toBe(true);
  expect(readGitSettings({}).home).toBe("");
});

test("settings: only the value 0 switches Conventional Commits off, as in the original", () => {
  expect(readGitSettings({ DANACO_TOOLS_GIT_CONVENTIONAL_COMMITS: "false" }).conventionalCommits).toBe(true);
  expect(readGitSettings({ DANACO_TOOLS_GIT_CONVENTIONAL_COMMITS: " 0 " }).conventionalCommits).toBe(false);
});

test("guard: maskResult names the kind, keeps short values and unquoted code expressions, and maskValue walks nested data", () => {
  const long = "abcdefghijklmnopqrstuvwxyz";
  expect(maskResult("API_TOKEN=" + long)).toEqual({ text: "API_TOKEN=[MASKED: credential value]", kinds: ["credential value"] });
  expect(maskResult("API_TOKEN=abcdefgh1234").text).toBe("API_TOKEN=abcdefgh1234");
  expect(maskResult("token = config.session.token_value_name").text).toBe("token = config.session.token_value_name");
  expect(maskResult("token = \"" + long + "\"").text).toBe("token = [MASKED: credential value]");
  expect(maskResult("x-api-key: " + long).kinds).toEqual(["key header"]);
  expect(maskResult("mysql -u root -p" + long + " db").text).toBe("mysql -u root -p[MASKED: command password] db");
  expect(maskResult("").kinds).toEqual([]);
  expect(maskValue({ a: ["SECRET=" + long, 1], b: { c: null, d: true } })).toEqual({ a: ["SECRET=[MASKED: credential value]", 1], b: { c: null, d: true } });
});

test("tools: settings come from the environment of the context and credentials in the diff are masked in text, data and view", async () => {
  const strict = makeFixture({ DANACO_TOOLS_GIT_STATUS_LIMIT_MAX: "3" });
  try {
    const limited = await call(strict, "GitStatus", { limit: 4 });
    expect(limited.error?.code).toBe("invalid_argument");
    write(strict.root, "a.txt", "one\ntwo\nAPI_TOKEN=abcdefghijklmnopqrstuvwxyz\n");
    const shown = await call(strict, "GitDiff");
    expect(shown.result?.text).toContain("API_TOKEN=[MASKED: credential value]");
    expect(JSON.stringify(shown.result?.view)).not.toContain("abcdefghijklmnopqrstuvwxyz");
    expect(JSON.stringify(shown.result?.data)).not.toContain("abcdefghijklmnopqrstuvwxyz");
  } finally {
    strict.cleanup();
  }
});
