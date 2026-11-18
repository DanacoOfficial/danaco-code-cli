// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { danacoMessages } from "../../src/hooks/danaco/messages-source.ts";
import {
  codeFingerprint,
  gitRunner,
  runKey,
  singleTest,
  testsInCommand,
  withoutHeredoc,
} from "../../src/hooks/danaco/quality/single-test.ts";
import type { SingleTestDeps } from "../../src/hooks/danaco/quality/single-test.ts";

const RECOGNITION: [string, [string, string][]][] = [
  ["python3 -m testy.rownolegle wszystkie",[["/tmp","python3 -m testy.rownolegle wszystkie"]]],
  ["/usr/bin/python3 -m unittest testy.test_a",[["/tmp","/usr/bin/python3 -m unittest testy.test_a"]]],
  ["cd app && timeout 600 pytest -q",[["/tmp/app","pytest -q"]]],
  ["go test ./...",[["/tmp","go test ./..."]]],
  ["npm test",[["/tmp","npm test"]]],
  ["npx vitest run",[["/tmp","npx vitest run"]]],
  ["danaco-config-tests manifest",[["/tmp","danaco-config-tests manifest"]]],
  ["danaco-guard-hook --test",[["/tmp","danaco-guard-hook --test"]]],
  ["danaco-descriptions-test",[["/tmp","danaco-descriptions-test"]]],
  ["pytest --help",[]],
  ["python3 -m http.server",[]],
  ["echo 'pytest' > notatka.txt",[]],
  ["git log --oneline",[]],
  ["ruff check . && python3 -m pytest x && go test ./a",[["/tmp","python3 -m pytest x"],["/tmp","go test ./a"]]],
  ["python3 - <<'EOF'\nimport os\nos.system('pytest')\nEOF",[]],
  ["cd /a/b && cd ../c && pytest",[["/a/c","pytest"]]],
  ["cd ~ && pytest",[["/tmp","pytest"]]],
  ["cd ~/x/../y; pytest -q",[["/tmp/y","pytest -q"]]],
  ["cd $HOME && pytest",[["/tmp","pytest"]]],
  ["cd ${DANACO_TEST_VAR}/q && pytest",[["/tmp/zm/q","pytest"]]],
  ["cd $NIE_MA && pytest",[["/tmp/$NIE_MA","pytest"]]],
  ["cd '/a b' && pytest",[["/tmp","pytest"]]],
  ["cd \"/q\" && go test",[["/q","go test"]]],
  ["pushd ../up && cargo test",[["/up","cargo test"]]],
  ["cd /a b && pytest",[["/tmp","pytest"]]],
  ["cd\t/tab\t&& pytest",[["/tab","pytest"]]],
  ["(cd sub && pytest -q)",[["/tmp/sub","pytest -q"]]],
  ["( pytest )",[["/tmp","pytest"]]],
  ["pytest -q | tee out.txt",[["/tmp","pytest -q"]]],
  ["pytest -q; go test ./... & cargo nextest run",[["/tmp","pytest -q"],["/tmp","go test ./..."],["/tmp","cargo nextest run"]]],
  ["sudo -u x env A=1 B=ą timeout -k 5 600s pytest  -q   a",[]],
  ["nice -n -5 go test",[["/tmp","go test"]]],
  ["FOO=1 BAR=2 npm run test:unit",[["/tmp","npm run test:unit"]]],
  ["pnpm exec vitest --run",[["/tmp","pnpm exec vitest --run"]]],
  ["yarn jest",[["/tmp","yarn jest"]]],
  ["bunx playwright test e2e",[["/tmp","bunx playwright test e2e"]]],
  ["bun test",[["/tmp","bun test"]]],
  ["bun run e2e",[["/tmp","bun run e2e"]]],
  ["npm run test",[["/tmp","npm run test"]]],
  ["npm run lint",[]],
  ["mocha",[["/tmp","mocha"]]],
  ["jest --ci",[["/tmp","jest --ci"]]],
  ["playwright test",[["/tmp","playwright test"]]],
  ["cargo test --list",[]],
  ["pytest --co -q",[]],
  ["pytest --collect-only",[]],
  ["go test -h",[]],
  ["node x.js --version",[]],
  ["vitest --listTests",[]],
  ["python3.11 -B -m pytest",[["/tmp","python3.11 -B -m pytest"]]],
  ["python -m unittest",[["/tmp","python -m unittest"]]],
  ["python3 -m testy.a.b",[["/tmp","python3 -m testy.a.b"]]],
  ["python3 -m testyx",[]],
  ["/opt/py/python3 -m pytest",[["/tmp","/opt/py/python3 -m pytest"]]],
  ["python3 -c 'import pytest'",[]],
  ["danaco-skill-test",[["/tmp","danaco-skill-test"]]],
  ["danaco-opisy-test x",[["/tmp","danaco-opisy-test x"]]],
  ["danaco-a-b-testy",[["/tmp","danaco-a-b-testy"]]],
  ["danaco-a-b-tests -x",[["/tmp","danaco-a-b-tests -x"]]],
  ["danaco-xyz-hook --test",[["/tmp","danaco-xyz-hook --test"]]],
  ["danaco-xyz-hook",[]],
  ["danaco-żółw-tests",[["/tmp","danaco-żółw-tests"]]],
  ["echo \"a && pytest\"",[]],
  ["echo 'a; go test' && pytest",[["/tmp","pytest"]]],
  ["echo \"q\\\" && pytest\"",[]],
  ["cat <<EOF\npytest\nEOF\npytest -q",[["/tmp","pytest -q"]]],
  ["cat <<-'EOF' <<\"X\"\npytest\nEOF\nX\ngo test",[["/tmp","go test"]]],
  ["cat <<EOF\npytest\n  EOF\ngo test",[["/tmp","go test"]]],
  ["a <<'E'\nb\nE",[]],
  ["",[]],
  ["   ",[]],
  ["\n\n",[]],
  ["pytest\n",[["/tmp","pytest"]]],
  ["pytest\ngo test\n",[["/tmp","pytest"],["/tmp","go test"]]],
  ["pytest\r\ngo test",[["/tmp","pytest"],["/tmp","go test"]]],
  ["env﻿pytest",[]],
  ["time pytest",[["/tmp","pytest"]]],
  ["exec go test",[["/tmp","go test"]]],
  ["command pytest",[["/tmp","pytest"]]],
  ["setsid nohup pytest",[["/tmp","pytest"]]],
  ["stdbuf -oL pytest",[["/tmp","pytest"]]],
  ["ionice -c3 pytest",[["/tmp","pytest"]]],
  ["timeout 5m pytest",[["/tmp","pytest"]]],
  ["timeout -s KILL 10 pytest",[]],
  ["cd /x\n pytest",[["/x","pytest"]]],
  ["cd /x && cd .. && cd ../.. && pytest",[["/","pytest"]]],
  ["cd // && pytest",[["//","pytest"]]],
  ["cd ///a && pytest",[["/a","pytest"]]],
  ["cd /a//b/./c/../d && pytest",[["/a/b/d","pytest"]]],
  ["cd .. && pytest",[["/","pytest"]]],
  ["pytest  x",[["/tmp","pytest x"]]],
  ["pytest\u001cx",[["/tmp","pytest x"]]],
  ["pytest x",[["/tmp","pytest x"]]],
  ["go test ./...",[["/tmp","go test ./..."]]],
  ["py.test",[["/tmp","py.test"]]],
  ["py.testx",[]],
  ["go testing",[]],
  ["cargo  test",[["/tmp","cargo test"]]],
  ["npm  run  test",[["/tmp","npm run test"]]],
];

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_DATE: "2026-01-01T00:00:00 +0000",
  GIT_COMMITTER_DATE: "2026-01-01T00:00:00 +0000",
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@t",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@t",
};

const FIXED_SECONDS = 1731960000;

let workspace = "";
let counter = 0;

/** Wykonuje polecenie git w katalogu z ustaloną tożsamością i datami. */
function git(...args: string[]): void {
  execFileSync("git", args, { env: GIT_ENV, stdio: "ignore" });
}

/** Tworzy repozytorium z jednym plikiem i jedną rewizją; zwraca jego katalog. */
function newRepository(): string {
  counter += 1;
  const repository = join(workspace, "repository-" + counter);
  mkdirSync(join(repository, "sub"), { recursive: true });
  git("init", "-q", "-b", "main", repository);
  writeFileSync(join(repository, "a.py"), "x = 1\n");
  writeFileSync(join(repository, "sub", "b.py"), "y = 1\n");
  git("-C", repository, "add", ".");
  git("-C", repository, "commit", "-qm", "a");
  return repository;
}

/** Buduje zależności hooka na stałym zegarze, z własnym katalogiem stanu pod katalogiem testów. */
function dependencies(state: string, extra: Partial<SingleTestDeps> = {}): SingleTestDeps {
  const clock = { now: () => FIXED_SECONDS * 1000, monotonicNow: () => 0, setTimeout: () => () => undefined };
  return {
    messages: danacoMessages(),
    env: { DANACO_SINGLE_TEST_DIR: state, HOME: "/home/konto" },
    clock,
    account: "tester",
    workingDirectory: workspace,
    hostName: "host.example",
    ...extra,
  };
}

/** Zwraca polecenie testu na powłoce w podanym katalogu jako zdarzenie hooka. */
function bashEvent(repository: string, command: string, id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { tool_name: "Bash", cwd: repository, session_id: "sesja-12345678", tool_input: { command }, tool_use_id: id, ...extra };
}

/** Zwraca odmowę z wyniku hooka albo `undefined`, gdy hook nie odmówił. */
function refusalOf(run: { output?: { hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string } } }) {
  return run.output?.hookSpecificOutput;
}

beforeAll(() => {
  workspace = mkdtempSync(join(tmpdir(), "danaco-single-test-"));
});

afterAll(() => {
  rmSync(workspace, { recursive: true, force: true });
});

test("testsInCommand recognizes the same test commands as the server hook", () => {
  for (const [command, expected] of RECOGNITION) expect(testsInCommand(command, "/tmp", { HOME: "/tmp", DANACO_TEST_VAR: "zm" }, "/tmp")).toEqual(expected);
});

test("testsInCommand follows directory changes and expands the home directory and variables", () => {
  expect(testsInCommand("cd /a/b && cd ../c && pytest", "/x")[0]?.[0]).toBe("/a/c");
  expect(testsInCommand("cd ~/p && pytest", "/x", {}, "/home/konto")[0]?.[0]).toBe("/home/konto/p");
  expect(testsInCommand("cd $ROOT/q && pytest", "/x", { ROOT: "/r" })[0]?.[0]).toBe("/r/q");
});

test("withoutHeredoc drops the body of an embedded document together with its closing line", () => {
  expect(withoutHeredoc("cat <<EOF\npytest\nEOF\ngo test")).toBe("cat <<EOF\ngo test");
  expect(withoutHeredoc("a\nb")).toBe("a\nb");
});

test("runKey is the first forty characters of the sha256 of root, command and state", () => {
  expect(runKey("/r", "pytest", "abc")).toBe("316436c232c272da90e5b1721afd5b2a0a1c9685");
});

test("codeFingerprint is stable for the same state and changes with the code and with untracked files", () => {
  const repository = newRepository();
  const run = gitRunner(8000);
  const first = codeFingerprint(repository, run, 20000);
  expect(first?.[0]).toBe(repository);
  expect(codeFingerprint(join(repository, "sub"), run, 20000)).toEqual(first);
  writeFileSync(join(repository, "a.py"), "x = 2\n");
  const changed = codeFingerprint(repository, run, 20000);
  expect(changed?.[1]).not.toBe(first?.[1]);
  writeFileSync(join(repository, "new.txt"), "n\n");
  expect(codeFingerprint(repository, run, 20000)?.[1]).not.toBe(changed?.[1]);
});

test("codeFingerprint returns nothing outside a git repository and for a missing directory", () => {
  const run = gitRunner(8000);
  expect(codeFingerprint(workspace, run, 20000)).toBeNull();
  expect(codeFingerprint(join(workspace, "missing"), run, 20000)).toBeNull();
});

test("a repeated test on unchanged code is refused with the previous result and the work-rules basis", () => {
  const repository = newRepository();
  const state = join(workspace, "state-repeat");
  const deps = dependencies(state);
  const test = "python3 -m pytest -q";
  expect(singleTest(bashEvent(repository, test, "u1"), "before", deps)).toEqual({ exitCode: 0 });
  const pending = JSON.parse(readFileSync(join(state, "tester", "oczekujace", "u1.json"), "utf8"));
  const fingerprint = codeFingerprint(repository, gitRunner(8000), 20000);
  const key = runKey(repository, test, fingerprint?.[1] ?? "");
  expect(pending).toEqual({ klucze: [{ klucz: key, test, korzen: repository }], sesja: "sesja-12345678", czas: FIXED_SECONDS });
  expect(readFileSync(join(state, "tester", "oczekujace", "u1.json"), "utf8")).toEndWith('"czas": 1731960000.0}');

  const finished = singleTest(bashEvent(repository, test, "u1", { tool_response: { stdout: "3 passed", stderr: "" } }), "after", deps);
  expect(finished).toEqual({ exitCode: 0 });
  expect(existsSync(join(state, "tester", "oczekujace", "u1.json"))).toBe(false);
  const resultFile = join(state, "tester", "wyniki", key + ".txt");
  expect(readFileSync(resultFile, "utf8")).toBe("# " + test + "\n# " + repository + ", 2024-11-18 20:00:00 UTC\n\n3 passed\n");
  expect(readFileSync(join(state, "tester", key + ".json"), "utf8")).toBe(
    '{"czas": "2024-11-18 20:00:00 UTC", "konto": "tester", "sesja": "sesja-12345678", "test": "' + test +
      '", "korzen": "' + repository + '", "plik_wyniku": "' + resultFile + '"}',
  );

  const repeated = singleTest(bashEvent(repository, test, "u2"), "before", deps);
  const refusal = refusalOf(repeated);
  expect(refusal?.permissionDecision).toBe("deny");
  expect(refusal?.permissionDecisionReason).toContain("[DANACO_RESOURCES_NOTICE]");
  expect(refusal?.permissionDecisionReason).toContain("§16.1");
  expect(refusal?.permissionDecisionReason).toContain("server `host`");
  expect(refusal?.permissionDecisionReason).toContain(resultFile);
  expect(repeated.output?.systemMessage).toBeTruthy();
});

test("a changed code state allows the same test again", () => {
  const repository = newRepository();
  const deps = dependencies(join(workspace, "state-changed"));
  const test = "pytest -q";
  singleTest(bashEvent(repository, test, "u1"), "before", deps);
  singleTest(bashEvent(repository, test, "u1", { tool_response: { stdout: "ok" } }), "after", deps);
  expect(refusalOf(singleTest(bashEvent(repository, test, "u2"), "before", deps))?.permissionDecision).toBe("deny");
  writeFileSync(join(repository, "a.py"), "x = 2\n");
  expect(singleTest(bashEvent(repository, test, "u3"), "before", deps)).toEqual({ exitCode: 0 });
  expect(singleTest(bashEvent(repository, "pytest -q other", "u4"), "before", deps)).toEqual({ exitCode: 0 });
});

test("an interrupted or background run leaves no record and does not block a repeat", () => {
  const repository = newRepository();
  const state = join(workspace, "state-interrupted");
  const deps = dependencies(state);
  singleTest(bashEvent(repository, "pytest -q", "u1"), "before", deps);
  singleTest(bashEvent(repository, "pytest -q", "u1", { tool_response: { stdout: "", interrupted: true } }), "after", deps);
  expect(singleTest(bashEvent(repository, "pytest -q", "u2"), "before", deps)).toEqual({ exitCode: 0 });

  const background = bashEvent(repository, "pytest -q tests/e", "u10", { tool_name: "mcp__Danaco__Bash" });
  background["tool_input"] = { command: "pytest -q tests/e", background: true };
  singleTest(background, "before", deps);
  singleTest({ ...background, tool_response: [{ type: "text", text: "Danaco Agent\nJOB job-7" }] }, "after", deps);
  expect(singleTest({ ...background, tool_use_id: "u11" }, "before", deps)).toEqual({ exitCode: 0 });

  const timedOut = bashEvent(repository, "pytest -q tests/f", "u12", { tool_name: "mcp__Danaco__Bash" });
  singleTest(timedOut, "before", deps);
  singleTest({ ...timedOut, tool_response: [{ type: "text", text: "BG 120s job-8 in progress" }] }, "after", deps);
  expect(singleTest({ ...timedOut, tool_use_id: "u13" }, "before", deps)).toEqual({ exitCode: 0 });
});

test("a failed run is recorded from the error field and blocks a repeat, an interrupted failure does not", () => {
  const repository = newRepository();
  const state = join(workspace, "state-failure");
  const deps = dependencies(state);
  singleTest(bashEvent(repository, "pytest -q tests/c", "u6"), "before", deps);
  singleTest(bashEvent(repository, "pytest -q tests/c", "u6", { error: "Exit code 1\nFAILED tests/c", is_interrupt: false }), "after-failure", deps);
  expect(refusalOf(singleTest(bashEvent(repository, "pytest -q tests/c", "u7"), "before", deps))?.permissionDecision).toBe("deny");
  const results = readdirSync(join(state, "tester", "wyniki"));
  expect(results).toHaveLength(1);
  expect(readFileSync(join(state, "tester", "wyniki", results[0] ?? ""), "utf8")).toEndWith("\n\nExit code 1\nFAILED tests/c\n");

  singleTest(bashEvent(repository, "pytest -q tests/d", "u8"), "before", deps);
  singleTest(bashEvent(repository, "pytest -q tests/d", "u8", { error: "Interrupted", is_interrupt: true }), "after-failure", deps);
  expect(singleTest(bashEvent(repository, "pytest -q tests/d", "u9"), "before", deps)).toEqual({ exitCode: 0 });
});

test("the legacy mode names behave like the current ones", () => {
  const repository = newRepository();
  const deps = dependencies(join(workspace, "state-legacy"));
  singleTest(bashEvent(repository, "pytest -q", "u1"), "przed", deps);
  singleTest(bashEvent(repository, "pytest -q", "u1", { tool_response: { stdout: "ok" } }), "po", deps);
  expect(refusalOf(singleTest(bashEvent(repository, "pytest -q", "u2"), "przed", deps))?.permissionDecision).toBe("deny");
});

test("a test run for several tests in one command records every one of them", () => {
  const repository = newRepository();
  const state = join(workspace, "state-several");
  const deps = dependencies(state);
  const command = "pytest a && cd sub && go test ./...";
  singleTest(bashEvent(repository, command, "m1"), "before", deps);
  singleTest(bashEvent(repository, command, "m1", { tool_response: { stdout: "ok" } }), "after", deps);
  expect(readdirSync(join(state, "tester", "wyniki"))).toHaveLength(2);
  const refusal = refusalOf(singleTest(bashEvent(repository, "cd sub && go test ./...", "m2"), "before", deps));
  expect(refusal?.permissionDecisionReason).toContain("`go test ./...`");
});

test("a command outside a git repository is neither blocked nor recorded", () => {
  const state = join(workspace, "state-outside");
  const deps = dependencies(state);
  expect(singleTest(bashEvent(workspace, "pytest", "m4"), "before", deps)).toEqual({ exitCode: 0 });
  expect(existsSync(join(state, "tester"))).toBe(false);
});

test("events of other tools, unknown modes and calls without an identifier are ignored", () => {
  const repository = newRepository();
  const state = join(workspace, "state-ignored");
  const deps = dependencies(state);
  expect(singleTest(bashEvent(repository, "pytest", "m6", { tool_name: "Read" }), "before", deps)).toEqual({ exitCode: 0 });
  expect(singleTest(bashEvent(repository, "pytest", "m7"), "unknown", deps)).toEqual({ exitCode: 0 });
  expect(singleTest("text", "before", deps)).toEqual({ exitCode: 0 });
  const withoutId = bashEvent(repository, "cargo test", "");
  singleTest(withoutId, "before", deps);
  expect(existsSync(join(state, "tester"))).toBe(false);
});

test("a malformed event ends with the hook error on the error output and the exit code zero", () => {
  const deps = dependencies(join(workspace, "state-error"));
  const run = singleTest({ tool_name: "Bash", tool_input: "text" }, "before", deps);
  expect(run.exitCode).toBe(0);
  expect(run.output).toBeUndefined();
  expect(run.stderr).toContain("danaco_rules_single_test_hook");
  expect(run.stderr).toContain("Tool call not blocked.");
});

test("a new state directory gets the sticky world-writable mode and the output is cut to its last characters", () => {
  const repository = newRepository();
  const state = join(workspace, "fresh", "state");
  const deps = dependencies(state);
  singleTest(bashEvent(repository, "cargo test", "m5"), "before", deps);
  expect(statSync(state).mode & 0o7777).toBe(0o1777);
  const long = "z".repeat(45000) + "KONIEC";
  singleTest(bashEvent(repository, "cargo test", "m5", { tool_response: long }), "after", deps);
  const file = readdirSync(join(state, "tester", "wyniki"))[0] ?? "";
  const text = readFileSync(join(state, "tester", "wyniki", file), "utf8");
  expect(text.endsWith("KONIEC\n")).toBe(true);
  expect(text.split("\n\n")[1]).toHaveLength(40000 + 1);
});

test("the cleanup removes visible files older than thirty days once a day and renews its marker", () => {
  const repository = newRepository();
  const state = join(workspace, "state-cleanup");
  const deps = dependencies(state);
  singleTest(bashEvent(repository, "pytest -q", "u1"), "before", deps);
  const account = join(state, "tester");
  mkdirSync(join(account, "wyniki", "deep", "x"), { recursive: true });
  const files: [string, number][] = [
    ["old.txt", 40], ["young.txt", 1], ["wyniki/old2.txt", 40], [".hidden", 40], ["wyniki/deep/x/old3.txt", 40], ["wyniki/.hidden2", 40], ["edge.txt", 30],
  ];
  for (const [name, age] of files) {
    const path = join(account, name);
    writeFileSync(path, "x");
    utimesSync(path, FIXED_SECONDS - age * 86400, FIXED_SECONDS - age * 86400);
  }
  singleTest(bashEvent(repository, "pytest -q", "u1", { tool_response: { stdout: "ok" } }), "after", deps);
  const present = (name: string) => existsSync(join(account, name));
  expect([present("old.txt"), present("wyniki/old2.txt"), present("wyniki/deep/x/old3.txt")]).toEqual([false, false, false]);
  expect([present("young.txt"), present(".hidden"), present("wyniki/.hidden2"), present("edge.txt")]).toEqual([true, true, true, true]);
  expect(present(".sprzatanie")).toBe(true);

  writeFileSync(join(account, "again.txt"), "x");
  utimesSync(join(account, "again.txt"), FIXED_SECONDS - 40 * 86400, FIXED_SECONDS - 40 * 86400);
  singleTest(bashEvent(repository, "pytest -q other", "u2"), "before", deps);
  singleTest(bashEvent(repository, "pytest -q other", "u2", { tool_response: { stdout: "ok" } }), "after", deps);
  expect(present("again.txt")).toBe(true);
});
