// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { expect, test } from "bun:test";
import {
  STOP_BLOCK_CAP,
  STOP_MAX_LOOPS,
  argumentAlias,
  canonicalProgram,
  deduplicate,
  hookKey,
  removeSkipped,
  resolveDanacoHooks,
} from "../../src/hooks/danaco/resolution.ts";
import { DANACO_HOOKS } from "../../src/hooks/danaco/catalog.ts";
import type { DanacoHookEntry } from "../../src/hooks/danaco/catalog.ts";

test("canonicalProgram maps a deployment name to its canonical name and strips the directory", () => {
  expect(canonicalProgram("dcc_guard_hook")).toBe("danaco-guard-hook");
  expect(canonicalProgram("/danaco-nexus/services/bin/dcc_work_hook")).toBe("danaco-work-hook");
  expect(canonicalProgram("danaco-session-hook")).toBe("danaco-session-hook");
});

test("argumentAlias rewrites an old argument name and leaves an unknown one unchanged", () => {
  expect(argumentAlias("przed")).toBe("before");
  expect(argumentAlias("tool")).toBe("tool");
});

test("hookKey treats the wildcard matcher and the empty matcher as the same registration", () => {
  const a: DanacoHookEntry = { event: "PreToolUse", program: "dcc_guard_hook", argument: "tool", matcher: "*", timeoutMs: 1, protected: true, purpose: "" };
  const b: DanacoHookEntry = { event: "PreToolUse", program: "danaco-guard-hook", argument: "tool", matcher: "", timeoutMs: 1, protected: true, purpose: "" };
  expect(hookKey(a)).toBe(hookKey(b));
});

test("deduplicate keeps the first of two registrations that share a key", () => {
  const a: DanacoHookEntry = { event: "PreToolUse", program: "dcc_guard_hook", argument: "tool", matcher: "*", timeoutMs: 1, protected: true, purpose: "first" };
  const b: DanacoHookEntry = { event: "PreToolUse", program: "danaco-guard-hook", argument: "tool", matcher: "", timeoutMs: 1, protected: true, purpose: "second" };
  const result = deduplicate([a, b]);
  expect(result.length).toBe(1);
  expect(result[0]?.purpose).toBe("first");
});

test("removeSkipped drops a skipped program everywhere except the kept events", () => {
  const skipped = removeSkipped(DANACO_HOOKS, ["danaco-work-hook"]);
  expect(skipped.some((entry) => entry.program === "dcc_work_hook" && entry.event === "PreToolUse")).toBe(false);
  expect(skipped.some((entry) => entry.program === "dcc_work_hook" && entry.event === "SessionStart")).toBe(true);
});

test("a rule-suffixed skip entry does not remove the registration", () => {
  const kept = removeSkipped(DANACO_HOOKS, ["danaco-work-hook:rule"]);
  expect(kept.length).toBe(DANACO_HOOKS.length);
});

test("resolveDanacoHooks returns the whole catalog when nothing is skipped", () => {
  expect(resolveDanacoHooks().length).toBe(DANACO_HOOKS.length);
});

test("the Stop block cap and loop limit match the server policy", () => {
  expect(STOP_BLOCK_CAP).toBe(7);
  expect(STOP_MAX_LOOPS).toBe(3);
});
