// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import * as R from "../../../src/hooks/danaco/work-mode/rules.ts";
import { MODES_DIRECTORY, cases, createBase, expected, noticeDeps, outcome } from "./rules-fixture.ts";

const corpus: string[] = cases("rules-corpus.json");
const original: { t: string; r: Record<string, { v?: unknown; e?: string }> }[] = expected("rules-expected.json.gz");
let base = "";
let fs = "";
let deps: R.RulesDeps;
const results: Record<string, unknown[]> = {};

beforeAll(() => {
  ({ base, fs } = createBase());
  const env = { HOME: "/home/cmp", TMPDIR: join(base, "tmp"), PATH: "/usr/bin:/bin", LANG: "C.UTF-8", DANACO_CODE_CLI_VARIABLES_FILE: join(base, "gw.json") };
  deps = { notice: noticeDeps(), env, codeDirectory: MODES_DIRECTORY, hostname: hostname() };
  const calls: Record<string, (text: string) => unknown> = {
    commands: (text) => R.commands(text),
    loops: (text) => R.loops(text),
    code_builtin: (text) => R.builtinCode(text),
    heredoki: (text) => R.heredocuments(text),
    write_targets: (text) => R.writeTargets(text),
    text_writes: (text) => R.textWrites(text),
    przypisania: (text) => R.assignments(text),
    variables_loop: (text) => R.loopVariables(text),
    scripts_files: (text) => R.scriptFiles(text, fs, deps, false),
    scripts_files_trusted: (text) => R.scriptFiles(text, fs, deps, true),
    lock_sudo: (text) => R.lockSudo(deps, text),
    lock_python: (text) => R.lockPython(deps, text, fs),
    lock_bulk: (text) => R.lockBulk(deps, text, fs, 20),
    lock_bulk_remote: (text) => R.lockBulk(deps, text, fs, 20, 0, true),
    lock_manual: (text) => R.lockManual(deps, text, fs),
    waiting_strict: (text) => R.waitingLock(deps, text, {}, true, false),
    waiting_lenient: (text) => R.waitingLock(deps, text, {}, false, false),
    waiting_bg: (text) => R.waitingLock(deps, text, { run_in_background: true }, true, false),
    lock_git: (text) => R.lockGit(deps, text),
    lock_production: (text) => R.lockProduction(deps, text),
    write_lock: (text) => R.writeLock(deps, text, fs),
    backup_lock: (text) => R.backupLock(deps, text, fs),
    removal_lock: (text) => R.removalLock(deps, text, fs),
    network_lock: (text) => R.networkLock(deps, text, fs),
    subagents_lock_shell: (text) => R.subagentsLockShell(deps, text),
    starts_agent: (text) => R.startsAgent(text),
    resume_session: (text) => R.resumeSession(deps, text),
    scope_targets: (text) => R.scopeTargets(deps, text, 0, fs),
    ban_agent: (text) => R.banAgentAbsolute(deps, "Bash", {}, text),
    deny_nested: (text) => R.denyNestedAgents(deps, "Bash", {}, text, false),
    too_large: (text) => R.tooLargeToAnalyse(text, env),
    in_background: (text) => R.inBackground(text, {}),
  };
  for (const [key, run] of Object.entries(calls)) results[key] = corpus.map((text) => outcome(base, () => run(text)));
});

afterAll(() => rmSync(base, { recursive: true, force: true }));

test("the corpus has the same commands as the recorded original results", () => {
  expect(original.map((row) => row.t)).toEqual(corpus);
});

for (const key of Object.keys(original[0]?.r ?? {})) {
  test(`the ${key} results for every corpus command match the original`, () => {
    expect(results[key]).toEqual(original.map((row) => row.r[key]));
  });
}
