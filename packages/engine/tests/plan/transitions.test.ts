// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/plan/transitions.test.ts
// Responsibility:   Testy przejść trybu planu: tryb powrotu, maszyna trybu, slugi, kolejność kroków i akceptacja.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { bindApproval, canTransition, composeSlug, currentStep, dependenciesSatisfied, isValidSlug, pickSlug, planReturnMode, progressOf, reminderFor, reorderSteps, slugFromSeed, stepViolations, transition } from "@danaco-code-cli/engine/plan/transitions.ts";
import type { PlanStep } from "@danaco-code-cli/engine/plan/transitions.ts";

const step = (id: string, dependsOn: string[] = [], status: PlanStep["status"] = "pending"): PlanStep => ({ id, text: id, status, dependsOn });

test("the mode restored after plan mode is a valid external mode other than plan", () => {
  expect(planReturnMode("acceptEdits", "default")).toBe("acceptEdits");
  expect(planReturnMode("manual", "acceptEdits")).toBe("default");
  expect(planReturnMode(undefined, "dontAsk")).toBe("dontAsk");
  for (const value of ["plan", "bubble", "wild", ""]) expect(planReturnMode(value, "default")).toBe("default");
});

test("the mode machine allows only the documented transitions and never a self transition", () => {
  expect(canTransition("off", "planning")).toBe(true);
  expect(canTransition("off", "approved")).toBe(false);
  expect(canTransition("planning", "awaiting_approval")).toBe(true);
  expect(canTransition("awaiting_approval", "rejected")).toBe(true);
  expect(canTransition("rejected", "planning")).toBe(true);
  expect(canTransition("approved", "executing")).toBe(true);
  expect(canTransition("executing", "awaiting_approval")).toBe(false);
  expect(canTransition("planning", "planning")).toBe(false);
  expect(transition("off", "executing").ok).toBe(false);
  expect(transition("off", "planning")).toEqual({ ok: true, value: "planning" });
});

test("slugs are built from the first words of the seed, lower-cased, hyphenated and trimmed", () => {
  expect(slugFromSeed("Add OAuth login to the API (v2)!", 4, 40)).toBe("add-oauth-login-to");
  expect(slugFromSeed("[Pasted text #1 +3 lines] fix bug", 4, 40)).toBe("fix-bug");
  expect(slugFromSeed("   ", 4, 40)).toBe("");
  expect(slugFromSeed("averyveryverylongword another", 4, 10)).toBe("averyveryv");
  expect(composeSlug(undefined, () => "amber-fox", 4, 40)).toBe("amber-fox");
  expect(composeSlug("Fix bug", () => "amber-fox", 4, 40)).toBe("fix-bug-amber-fox");
});

test("slug validation rejects uppercase, double hyphens, overlong values and windows device names", () => {
  expect(isValidSlug("fix-bug-amber-fox")).toBe(true);
  expect(isValidSlug("Fix-bug")).toBe(false);
  expect(isValidSlug("fix--bug")).toBe(false);
  expect(isValidSlug("-fix")).toBe(false);
  expect(isValidSlug("con")).toBe(false);
  expect(isValidSlug("a".repeat(101))).toBe(false);
  expect(isValidSlug(42)).toBe(false);
});

test("slug picking retries on collisions up to the limit and reports when every attempt collided", () => {
  const words = ["one", "two", "three"];
  let index = 0;
  const random = () => words[index++ % words.length] as string;
  expect(pickSlug("fix", new Set(["fix-one.md"]), random, { words: 4, maxLength: 40, retries: 10, suffix: ".md" })).toEqual({ slug: "fix-two", collided: false });
  index = 0;
  expect(pickSlug("fix", new Set(["fix-one.md", "fix-two.md", "fix-three.md"]), random, { words: 4, maxLength: 40, retries: 3, suffix: ".md" }).collided).toBe(true);
});

test("step violations report empty ids, duplicates, unknown dependencies and cycles", () => {
  expect(stepViolations([step("a"), step("b", ["a"])])).toEqual([]);
  expect(stepViolations([step(""), step("x"), step("x")])).toEqual(["step id must not be empty", "duplicate step id x"]);
  expect(stepViolations([step("a", ["zzz"])])).toEqual(["step a depends on unknown step zzz"]);
  expect(stepViolations([step("a", ["b"]), step("b", ["a"])]).some((violation) => violation.startsWith("dependency cycle"))).toBe(true);
});

test("reordering keeps dependencies before dependents and rejects incomplete or unknown orders", () => {
  const steps = [step("a"), step("b", ["a"]), step("c")];
  expect(reorderSteps(steps, ["c", "a", "b"]).ok).toBe(true);
  expect(reorderSteps(steps, ["b", "a", "c"]).ok).toBe(false);
  expect(reorderSteps(steps, ["a", "b"]).ok).toBe(false);
  expect(reorderSteps(steps, ["a", "b", "zzz"]).ok).toBe(false);
  expect(reorderSteps(steps, ["a", "a", "b"]).ok).toBe(false);
});

test("a step is executable only when its dependencies are done or skipped and progress counts both", () => {
  const steps = [step("a", [], "done"), step("b", [], "skipped"), step("c", ["a", "b"], "pending"), step("d", ["c"], "pending")];
  expect(dependenciesSatisfied(steps[2] as PlanStep, steps)).toBe(true);
  expect(dependenciesSatisfied(steps[3] as PlanStep, steps)).toBe(false);
  expect(progressOf(steps)).toBe(0.5);
  expect(progressOf([])).toBe(0);
  expect(currentStep(steps)?.id).toBe("c");
  expect(currentStep([step("x", [], "in_progress"), step("y")])?.id).toBe("x");
});

test("approval binding distinguishes unbound, answered, mismatched, digest-mismatched and bound answers", () => {
  const pending = { requestId: "r1", from: "agent", planFilePath: "p.md", planDigest: "abc", at: 1, answered: false };
  const answer = { requestId: "r1", approved: true, at: 2 };
  expect(bindApproval(undefined, answer, false)).toBe("unbound");
  expect(bindApproval({ ...pending, answered: true }, answer, false)).toBe("already_answered");
  expect(bindApproval(pending, { ...answer, requestId: "r2" }, false)).toBe("mismatch");
  expect(bindApproval(pending, answer, true)).toBe("plan_digest_mismatch");
  expect(bindApproval(pending, { ...answer, planDigest: "abc" }, true)).toBe("bound");
  expect(bindApproval(pending, { ...answer, approved: false }, true)).toBe("bound");
});

test("reminders are skipped within the turn gap and the full reminder recurs every n attachments", () => {
  const config = { fullReminderEvery: 3, turnsBetweenReminders: 2 };
  expect(reminderFor({ turnsSinceLast: 0, attachmentsSoFar: 0, forceFull: false }, config)).toBe("full");
  expect(reminderFor({ turnsSinceLast: 1, attachmentsSoFar: 1, forceFull: false }, config)).toBeUndefined();
  expect(reminderFor({ turnsSinceLast: 2, attachmentsSoFar: 1, forceFull: false }, config)).toBe("sparse");
  expect(reminderFor({ turnsSinceLast: 2, attachmentsSoFar: 3, forceFull: false }, config)).toBe("full");
  expect(reminderFor({ turnsSinceLast: 2, attachmentsSoFar: 1, forceFull: true }, config)).toBe("full");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
