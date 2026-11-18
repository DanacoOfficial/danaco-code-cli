// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { danacoMessages } from "../../src/hooks/danaco/messages-source.ts";
import { directoryChange, inHome } from "../../src/hooks/danaco/session/directory-change.ts";
import { languageHook, repositoryRoot } from "../../src/hooks/danaco/session/language-hook.ts";
import type { Clock } from "../../src/shared/index.ts";

const IN_HOME_CASES: [string, boolean][] = [["/danaco-server/danaco-users/konto-x",true],["/danaco-server/danaco-users/konto-x/praca",true],["/danaco-server/danaco-users/konto-x/sessions/danaco-lex/2026-10-11-abc/work",false],["/danaco-nexus/danaco-users/danaco-official/danaco-diagnostic/sessions/danaco-nexus-server/2026-10-14-abc",false],["/danaco-server/danaco-users/danaco-official/danaco-diagnostic/sessionsx",true],["/danaco-server/danaco-projects/danaco-diagnostic",false],["/tmp",false],["/danaco-nexus/danaco-users/danaco-official/danaco-diagnostic/.claude",true],["/danaco-server/danaco-users/danaco-official/danaco-diagnostic",true],["/danaco-server/danaco-users/danaco-official/danaco-diagnostic/.claude",true],["/danaco-nexus/danaco-users/danaco-code-cli/danaco-nexus-agent/memory",true],["/danaco-server/danaco-users/danaco-official",false],["/danaco-server/danaco-users/danaco-code-cli",false],["/danaco-server/danaco-users/danaco-official/danaco-official/previews",false],["/danaco-nexus/danaco-users/danaco-official/",false],["/tmp/",false],["/ścieżka z żółwiem",false],["/danaco-x/danaco-users/sessions",false],["/danaco-x/danaco-users/a/sessions/",false],["/DANACO-x/danaco-users/a",false],["/danaco-x/danaco-users/",false],["relative/danaco-users/a",false],["",false]];
const BANNER_PLAIN = "[DANACO_SESSION_NOTICE] Danaco Agent 5.0: Session working directory changed to `/tmp`.\nKatalog roboczy sesji zmieniony na `/tmp`.";
const BANNER_HOME = "[DANACO_SESSION_NOTICE] Danaco Agent 5.0: Session working directory changed to `/danaco-server/danaco-users/konto-x/praca` (home directory of the account). Results belong in the project directory.\nKatalog roboczy sesji zmieniony na `/danaco-server/danaco-users/konto-x/praca` (katalog domowy konta). Wyniki należą do katalogu projektu.";
const FORBIDDEN_TERMS = "# komentarz\n# term\treplacement\tscope\tnote\n\nalfa beta\tTermin A\ttext\tplan 8.6\n   \ngamma\tTermin B\tany\tuwaga; plan 8.6 rozdz.\nza malo\tTermin C\ttext\ntylko nazwa\tTermin D\tname\tplan 8.6\nclaude code\tDanaco Code\tany\tplan 8.6\nbez planu\tTermin E\ttext\tinna uwaga\r\ndelta\tTermin F\ttext\tplan 8.6\tpiąta kolumna\nżółw\tTermin „G”\tany\tplan 8.6";
const REQUIREMENT_WITH_TERMS = "[DANACO_SESSION_NOTICE] Danaco Agent 5.0: Danaco Official requires responses, step descriptions, reports and final response in correct Polish with full diacritical marks. Subagent instructions also in Polish; only command names, file names, paths, flags and code remain in original.\nDanaco Official wymaga odpowiedzi, opisów kroków, raportów i odpowiedzi końcowej w poprawnym języku polskim z pełnymi znakami diakrytycznymi. Instrukcje dla podagentów również po polsku; w oryginale pozostają wyłącznie nazwy poleceń, plików, ścieżek, flag i kod.\n\n[DANACO_SESSION_NOTICE] Danaco Agent 5.0: Danaco Official prohibited expressions “alfa beta” with the binding term “Termin A”; “gamma” with the binding term “Termin B”; “delta” with the binding term “Termin F”; “żółw” with the binding term “Termin „G”” in texts and names. Binding terms from Danaco glossary applied in their place.\nDanaco Official zabronił określeń „alfa beta” z wiążącym terminem „Termin A”; „gamma” z wiążącym terminem „Termin B”; „delta” z wiążącym terminem „Termin F”; „żółw” z wiążącym terminem „Termin „G”” w tekstach i nazwach. W ich miejsce stosowane są wiążące terminy ze słownika Danaco.";
const REQUIREMENT_ONLY = "[DANACO_SESSION_NOTICE] Danaco Agent 5.0: Danaco Official requires responses, step descriptions, reports and final response in correct Polish with full diacritical marks. Subagent instructions also in Polish; only command names, file names, paths, flags and code remain in original.\nDanaco Official wymaga odpowiedzi, opisów kroków, raportów i odpowiedzi końcowej w poprawnym języku polskim z pełnymi znakami diakrytycznymi. Instrukcje dla podagentów również po polsku; w oryginale pozostają wyłącznie nazwy poleceń, plików, ścieżek, flag i kod.";
const REMINDER = "[DANACO_SESSION_NOTICE] Danaco Agent 5.0: Danaco Official reminds: response conducted in Polish.\nDanaco Official przypomina: odpowiedź prowadzona w języku polskim.";
const FIRST_REMINDER_STATE = "{\"reminded\": true}";
const KEPT_STATE = "{\"\\u017c\": \"\\u0105\", \"reminded\": true}";
const RESET_STATE = "{\"reminded\": true}";

const fixedClock: Clock = { now: () => Date.UTC(2027, 0, 15, 8, 0, 0), monotonicNow: () => 0, setTimeout: () => () => {} };

function withDirectory(action: (directory: string) => void): void {
  const directory = mkdtempSync(join(tmpdir(), "danaco-session-hooks-"));
  try {
    action(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("inHome recognizes an account home directory outside session directories exactly as the server does", () => {
  for (const [path, wanted] of IN_HOME_CASES) expect(inHome(path)).toBe(wanted);
});

test("the directory hook returns a plain banner for an ordinary directory and a warning banner for an account home", () => {
  const messages = danacoMessages();
  expect(directoryChange({ new_cwd: "/tmp" }, { messages, clock: fixedClock })).toEqual({ exitCode: 0, output: { systemMessage: BANNER_PLAIN } });
  const home = directoryChange({ new_cwd: "/danaco-server/danaco-users/konto-x/praca" }, { messages, clock: fixedClock });
  expect(home).toEqual({ exitCode: 0, output: { systemMessage: BANNER_HOME } });
});

test("the directory hook writes the change flag into the session state directory in the server file format", () => {
  withDirectory((directory) => {
    const messages = danacoMessages();
    directoryChange({ new_cwd: "/tmp", old_cwd: "/poprzedni" }, { messages, sessionDirectory: directory, clock: fixedClock });
    const flag = join(directory, "hook-state", "cwd.json");
    expect(readFileSync(flag, "utf8")).toBe('{"path": "/tmp", "previous": "/poprzedni", "home": false, "time": "2027-01-15 08:00:00 UTC"}');
    directoryChange({ new_cwd: "/danaco-server/danaco-users/konto-x" }, { messages, sessionDirectory: directory, clock: fixedClock });
    expect(readFileSync(flag, "utf8")).toBe('{"path": "/danaco-server/danaco-users/konto-x", "previous": null, "home": true, "time": "2027-01-15 08:00:00 UTC"}');
  });
});

test("the directory hook writes no flag without an existing session directory and stays silent without a new directory", () => {
  withDirectory((directory) => {
    const messages = danacoMessages();
    const missing = join(directory, "missing");
    expect(directoryChange({ new_cwd: "/tmp" }, { messages, sessionDirectory: missing, clock: fixedClock }).output).toEqual({ systemMessage: BANNER_PLAIN });
    expect(existsSync(missing)).toBe(false);
    expect(directoryChange({ new_cwd: 5 }, { messages, sessionDirectory: directory, clock: fixedClock })).toEqual({ exitCode: 0 });
    expect(directoryChange([], { messages, sessionDirectory: directory, clock: fixedClock })).toEqual({ exitCode: 0 });
    expect(existsSync(join(directory, "hook-state"))).toBe(false);
  });
});

function languageDeps(directory: string, env: Record<string, string> = {}) {
  return { messages: danacoMessages(), env: { DANACO_CONFIG_ROOT: join(directory, "root"), ...env }, stateDirectory: join(directory, "state"), hostName: "host.example" };
}

function writeTerms(directory: string): void {
  mkdirSync(join(directory, "root", "danaco-server-config", "rules"), { recursive: true });
  writeFileSync(join(directory, "root", "danaco-server-config", "rules", "forbidden-terms.tsv"), FORBIDDEN_TERMS, "utf8");
}

test("the language hook adds the language requirement with the forbidden terms selected exactly as on the server", () => {
  withDirectory((directory) => {
    writeTerms(directory);
    const run = languageHook({ hook_event_name: "SessionStart" }, languageDeps(directory));
    expect(run).toEqual({ exitCode: 0, output: { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: REQUIREMENT_WITH_TERMS } } });
    const subagent = languageHook({ hook_event_name: "SubagentStart" }, languageDeps(directory));
    expect(subagent.output?.hookSpecificOutput).toEqual({ hookEventName: "SubagentStart", additionalContext: REQUIREMENT_WITH_TERMS });
  });
});

test("the language hook adds the requirement alone when the forbidden terms file is missing", () => {
  withDirectory((directory) => {
    const run = languageHook({}, languageDeps(directory));
    expect(run.output?.hookSpecificOutput).toEqual({ hookEventName: "SessionStart", additionalContext: REQUIREMENT_ONLY });
  });
});

test("the language hook reminds once per session after a tool call and always when the session is unknown", () => {
  withDirectory((directory) => {
    const deps = languageDeps(directory);
    const event = { hook_event_name: "PostToolUse", session_id: "s1" };
    expect(languageHook(event, deps)).toEqual({ exitCode: 0, output: { hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: REMINDER } } });
    expect(readFileSync(join(directory, "state", "language", "s1.json"), "utf8")).toBe(FIRST_REMINDER_STATE);
    expect(languageHook(event, deps)).toEqual({ exitCode: 0 });
    const unknown = { hook_event_name: "PostToolUse" };
    expect(languageHook(unknown, deps).output).toBeDefined();
    expect(languageHook(unknown, deps).output).toBeDefined();
  });
});

test("the reminder state keeps other fields of an existing file and replaces content that is not an object", () => {
  withDirectory((directory) => {
    const deps = languageDeps(directory);
    mkdirSync(join(directory, "state", "language"), { recursive: true });
    writeFileSync(join(directory, "state", "language", "pre.json"), '{"ż": "ą", "reminded": false}', "utf8");
    writeFileSync(join(directory, "state", "language", "zly.json"), "[1, 2]", "utf8");
    expect(languageHook({ hook_event_name: "PostToolUse", session_id: "pre" }, deps).output).toBeDefined();
    expect(readFileSync(join(directory, "state", "language", "pre.json"), "utf8")).toBe(KEPT_STATE);
    expect(languageHook({ hook_event_name: "PostToolUse", session_id: "zly" }, deps).output).toBeDefined();
    expect(readFileSync(join(directory, "state", "language", "zly.json"), "utf8")).toBe(RESET_STATE);
  });
});

test("a session that skips the language hook gets no text, while its subagent still does", () => {
  withDirectory((directory) => {
    for (const entry of ["danaco-language-hook", "danaco-language-hook:rule"]) {
      const deps = languageDeps(directory, { DANACO_SKIPPED_HOOKS: entry });
      expect(languageHook({ hook_event_name: "SessionStart" }, deps)).toEqual({ exitCode: 0 });
      expect(languageHook({ hook_event_name: "PostToolUse", session_id: "s1" }, deps)).toEqual({ exitCode: 0 });
      expect(languageHook({ hook_event_name: "SubagentStart" }, deps).output).toBeDefined();
    }
  });
});

test("a failure of the language hook ends with exit code zero and an error notice instead of output", () => {
  withDirectory((directory) => {
    const run = languageHook([], languageDeps(directory));
    expect(run.exitCode).toBe(0);
    expect(run.output).toBeUndefined();
    expect(run.stderr).toContain("[DANACO_SESSION_NOTICE]");
    expect(run.stderr).toContain("danaco_lang_policy_hook");
  });
});

test("repositoryRoot uses the configured variable and otherwise the directory named after the short host name", () => {
  expect(repositoryRoot({ DANACO_CONFIG_ROOT: "/srv/config" }, "host.example")).toBe("/srv/config");
  expect(repositoryRoot({}, "host.example")).toBe("/host/danaco-config");
});
