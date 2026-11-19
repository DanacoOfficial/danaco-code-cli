// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy katalogu hooków Danaco: rejestracje, zdarzenia, limity czasu i lista programów chronionych.

import { expect, test } from "bun:test";
import { DANACO_HOOKS, hookPrograms, hooksForEvent, isProtectedProgram } from "../../src/hooks/danaco/catalog.ts";

test("the catalog holds every server registration across all thirteen events", () => {
  expect(DANACO_HOOKS.length).toBe(37);
  expect(new Set(DANACO_HOOKS.map((entry) => entry.event)).size).toBe(13);
  expect(hookPrograms().length).toBe(15);
});

test("the catalog registers the full set of distinct Danaco hook programs", () => {
  const programs = hookPrograms();
  for (const expected of [
    "dcc_guard_hook",
    "dcc_work_hook",
    "dcc_session_postwrite_hook",
    "dcc_programs_hook",
    "dcc_review_mandatory_hook",
    "dcc_studio_mandatory_hook",
    "dcc_rules_single_test_hook",
    "dcc_permission_autogrant_hook",
    "dcc_lang_policy_hook",
    "dcc_session_hook",
    "dcc_secrets_policy_hook",
    "dcc_session_cwd_change_hook",
    "dcc_request_agent",
    "dcc_compliance_agent",
    "dcc_brevity_agent",
  ]) {
    expect(programs).toContain(expected);
  }
});

test("an entry is flagged protected exactly when its program is on the protected list", () => {
  for (const entry of DANACO_HOOKS) expect(entry.protected).toBe(isProtectedProgram(entry.program));
});

test("the PreToolUse event runs the guard and work hooks first under the wildcard matcher", () => {
  const pre = hooksForEvent("PreToolUse");
  expect(pre.length).toBe(7);
  expect(pre[0]?.program).toBe("dcc_guard_hook");
  expect(pre[0]?.matcher).toBe("*");
  expect(pre[1]?.program).toBe("dcc_work_hook");
});

test("the mandatory review hook has a five second limit before a tool and ten seconds after", () => {
  const before = hooksForEvent("PreToolUse").find((entry) => entry.program === "dcc_review_mandatory_hook");
  const after = hooksForEvent("PostToolUse").find((entry) => entry.program === "dcc_review_mandatory_hook");
  expect(before?.timeoutMs).toBe(5000);
  expect(after?.timeoutMs).toBe(10000);
});

test("the Stop event includes the long-lived async re-wake work hook", () => {
  const stop = hooksForEvent("Stop");
  expect(stop.length).toBe(6);
  const rewake = stop.find((entry) => entry.asyncRewake === true);
  expect(rewake?.program).toBe("dcc_work_hook");
  expect(rewake?.argument).toBe("czuwaj");
  expect(rewake?.timeoutMs).toBe(86400000);
});

test("the session hook handles a failed stop under its own StopFailure event", () => {
  const failure = hooksForEvent("StopFailure");
  expect(failure.length).toBe(1);
  expect(failure[0]?.program).toBe("dcc_session_hook");
  expect(hooksForEvent("SubagentStop").map((entry) => entry.program)).toEqual(["dcc_work_hook"]);
});

test("the directory hook is registered under CwdChanged and not under SessionEnd", () => {
  expect(hooksForEvent("CwdChanged").map((entry) => entry.program)).toEqual(["dcc_session_cwd_change_hook"]);
  expect(hooksForEvent("SessionEnd").map((entry) => entry.program)).toEqual(["dcc_session_hook"]);
});

test("the single-test hook also runs after a failed tool call with the after-failure argument", () => {
  const failure = hooksForEvent("PostToolUseFailure");
  expect(failure.length).toBe(1);
  expect(failure[0]?.program).toBe("dcc_rules_single_test_hook");
  expect(failure[0]?.argument).toBe("after-failure");
  expect(failure[0]?.timeoutMs).toBe(15000);
});

test("the programs hook runs after a program description is read, not after every tool", () => {
  const after = hooksForEvent("PostToolUse").find((entry) => entry.program === "dcc_programs_hook");
  expect(after?.matcher).toContain("ProgramsDescribe");
  expect(after?.matcher).not.toContain("Bash");
});

test("a purpose is present only for registrations documented by the server configuration", () => {
  const documented = DANACO_HOOKS.filter((entry) => entry.purpose !== undefined);
  expect(documented.length).toBe(19);
  expect(documented.every((entry) => entry.protected)).toBe(true);
  expect(DANACO_HOOKS.find((entry) => entry.program === "dcc_request_agent")?.purpose).toBeUndefined();
});

test("non-protected helper hooks are not flagged as protected", () => {
  expect(isProtectedProgram("dcc_permission_autogrant_hook")).toBe(false);
  expect(isProtectedProgram("dcc_review_mandatory_hook")).toBe(false);
  expect(isProtectedProgram("dcc_request_agent")).toBe(false);
});
