// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { expect, test } from "bun:test";
import { DANACO_HOOKS, hookPrograms, hooksForEvent, isProtectedProgram } from "../../src/hooks/danaco/catalog.ts";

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

test("every entry whose program is protected is flagged protected in the catalog", () => {
  for (const entry of DANACO_HOOKS) {
    if (isProtectedProgram(entry.program)) expect(entry.protected).toBe(true);
  }
});

test("the PreToolUse event runs the guard and work hooks first under the wildcard matcher", () => {
  const pre = hooksForEvent("PreToolUse");
  expect(pre[0]?.program).toBe("dcc_guard_hook");
  expect(pre[0]?.matcher).toBe("*");
  expect(pre[1]?.program).toBe("dcc_work_hook");
});

test("the Stop event includes the long-lived async re-wake work hook", () => {
  const stop = hooksForEvent("Stop");
  const rewake = stop.find((entry) => entry.asyncRewake === true);
  expect(rewake?.program).toBe("dcc_work_hook");
  expect(rewake?.argument).toBe("czuwaj");
  expect(rewake?.timeoutMs).toBe(86400000);
});

test("hooksForEvent returns only the entries registered for the requested event", () => {
  const post = hooksForEvent("PostToolUse");
  expect(post.length).toBeGreaterThan(0);
  expect(post.every((entry) => entry.event === "PostToolUse")).toBe(true);
});

test("non-protected helper hooks are not flagged as protected", () => {
  expect(isProtectedProgram("dcc_permission_autogrant_hook")).toBe(false);
  expect(isProtectedProgram("dcc_review_mandatory_hook")).toBe(false);
  expect(isProtectedProgram("dcc_request_agent")).toBe(false);
});
