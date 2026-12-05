// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/plan/plan-store.test.ts
// Responsibility:   Testy store planu na jądrze sesji: tryb planu, edycja dokumentu, akceptacja, wykonanie i przypomnienia.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { systemClock } from "@danaco-code-cli/shared/index.ts";
import { AppendOnlyJournal, EventBus, SessionKernel, VirtualClock, resolveCoreConfig } from "@danaco-code-cli/engine/core/index.ts";
import { resolvePlanConfig } from "@danaco-code-cli/engine/plan/keys.ts";
import { createPlanStore } from "@danaco-code-cli/engine/plan/plan-store.ts";
import type { PlanState, PlanView } from "@danaco-code-cli/engine/plan/plan-store.ts";
import type { PlanStep } from "@danaco-code-cli/engine/plan/transitions.ts";

const ID = "plan";

function kernel(env: Record<string, string> = {}): SessionKernel {
  const k = new SessionKernel("session-plan", new EventBus(new AppendOnlyJournal(), new VirtualClock("virtual", systemClock, 1000), "block", 100), resolveCoreConfig({}));
  k.register(createPlanStore({ config: resolvePlanConfig(env), randomWord: () => "amber-fox" }));
  return k;
}

const step = (id: string, dependsOn: string[] = []): PlanStep => ({ id, text: `Step ${id}`, status: "pending", dependsOn });
const state = (k: SessionKernel): PlanState => k.state<PlanState>(ID);
const view = (k: SessionKernel): PlanView => k.view<PlanView>(ID);

function planned(env: Record<string, string> = {}): SessionKernel {
  const k = kernel(env);
  k.dispatch(ID, { type: "plan.enter", payload: { slugSeed: "Fix the login bug" }, actor: "operator" });
  k.dispatch(ID, { type: "plan.setDocument", payload: { title: "Login", steps: [step("a"), step("b", ["a"])] }, actor: "model" });
  return k;
}

test("entering plan mode derives a slug and file path, arms a full reminder and starts an empty document", () => {
  const k = kernel();
  expect(view(k).mode).toBe("off");
  expect(k.dispatch(ID, { type: "plan.enter", payload: { slugSeed: "Fix the login bug", takenFiles: ["fix-the-login-bug-amber-fox.md"] }, actor: "operator" }).ok).toBe(true);
  const s = state(k);
  expect(s.mode).toBe("planning");
  expect(s.document?.slug).toBe("fix-the-login-bug-amber-fox");
  expect(s.planFilePath).toBe(".danaco/plans/fix-the-login-bug-amber-fox.md");
  expect(s.pendingAttachment).toEqual({ type: "plan_mode", reminder: "full", planFilePath: s.planFilePath ?? "", planExists: false });
  expect(k.dispatch(ID, { type: "plan.enter", payload: {}, actor: "operator" }).ok).toBe(false);
  expect(k.dispatch(ID, { type: "plan.exit", payload: {}, actor: "operator" }).ok).toBe(true);
  expect(state(k).pendingAttachment?.type).toBe("plan_mode_exit");
  expect(k.dispatch(ID, { type: "plan.exit", payload: {}, actor: "operator" }).ok).toBe(false);
});

test("entering plan mode remembers the previous permission mode and leaving reports it for restoring", () => {
  const k = kernel();
  k.dispatch(ID, { type: "plan.enter", payload: { returnMode: "acceptEdits" }, actor: "operator" });
  expect(state(k).returnMode).toBe("acceptEdits");
  k.dispatch(ID, { type: "plan.exit", payload: {}, actor: "operator" });
  expect(view(k).returnMode).toBe("acceptEdits");
  for (const invalid of ["plan", "bubble", "wild"]) {
    const other = kernel({ DANACO_CODE_CLI_PLAN_RETURN_MODE: "dontAsk" });
    other.dispatch(ID, { type: "plan.enter", payload: { returnMode: invalid }, actor: "operator" });
    expect(state(other).returnMode).toBe("dontAsk");
  }
  const aliased = kernel();
  aliased.dispatch(ID, { type: "plan.enter", payload: { returnMode: "manual" }, actor: "operator" });
  expect(state(aliased).returnMode).toBe("default");
});

test("an explicit slug must be valid and re-entering with an existing file arms the re-entry attachment", () => {
  const k = kernel();
  expect(k.dispatch(ID, { type: "plan.enter", payload: { slug: "Bad Slug" }, actor: "operator" }).ok).toBe(false);
  k.dispatch(ID, { type: "plan.enter", payload: { slug: "good-slug" }, actor: "operator" });
  k.dispatch(ID, { type: "plan.observeFile", payload: { exists: true }, actor: "system" });
  k.dispatch(ID, { type: "plan.exit", payload: {}, actor: "operator" });
  k.dispatch(ID, { type: "plan.enter", payload: {}, actor: "operator" });
  expect(state(k).pendingAttachment?.type).toBe("plan_mode_reentry");
  expect(state(k).document?.slug).toBe("good-slug");
});

test("the document is editable only while planning or after rejection and respects the step limit", () => {
  const k = planned({ DANACO_CODE_CLI_PLAN_MAX_STEPS: "3" });
  expect(k.dispatch(ID, { type: "plan.addStep", payload: { step: step("c", ["b"]) }, actor: "operator" }).ok).toBe(true);
  expect(k.dispatch(ID, { type: "plan.addStep", payload: { step: step("d") }, actor: "operator" }).ok).toBe(false);
  expect(k.dispatch(ID, { type: "plan.addStep", payload: { step: { ...step("e"), text: "  " } }, actor: "operator" }).ok).toBe(false);
  expect(k.dispatch(ID, { type: "plan.editStep", payload: { id: "c", text: "Step C renamed", dependsOn: ["a"] }, actor: "operator" }).ok).toBe(true);
  expect(k.dispatch(ID, { type: "plan.editStep", payload: { id: "a", dependsOn: ["c"] }, actor: "operator" }).ok).toBe(false);
  expect(k.dispatch(ID, { type: "plan.reorderSteps", payload: { order: ["a", "c", "b"] }, actor: "operator" }).ok).toBe(true);
  expect(k.dispatch(ID, { type: "plan.reorderSteps", payload: { order: ["b", "a", "c"] }, actor: "operator" }).ok).toBe(false);
  expect(k.dispatch(ID, { type: "plan.removeStep", payload: { id: "a" }, actor: "operator" }).ok).toBe(true);
  expect(state(k).document?.steps.map((item) => item.id)).toEqual(["c", "b"]);
  expect(state(k).document?.steps.every((item) => !item.dependsOn.includes("a"))).toBe(true);
  expect(k.dispatch(ID, { type: "plan.markStep", payload: { id: "c", status: "done" }, actor: "model" }).ok).toBe(false);
});

test("proposing requires a non-empty plan within the byte limit and moves to awaiting approval", () => {
  const k = kernel();
  k.dispatch(ID, { type: "plan.enter", payload: {}, actor: "operator" });
  expect(k.dispatch(ID, { type: "plan.propose", payload: { requestId: "r1", from: "main", planDigest: "d", planBytes: 10 }, actor: "model" }).ok).toBe(false);
  k.dispatch(ID, { type: "plan.setDocument", payload: { steps: [step("a")] }, actor: "model" });
  expect(k.dispatch(ID, { type: "plan.propose", payload: { requestId: "r1", from: "main", planDigest: "d", planBytes: 40000 }, actor: "model" }).ok).toBe(false);
  expect(k.dispatch(ID, { type: "plan.propose", payload: { requestId: "", from: "main", planDigest: "d", planBytes: 10 }, actor: "model" }).ok).toBe(false);
  expect(k.dispatch(ID, { type: "plan.propose", payload: { requestId: "r1", from: "main", planDigest: "d", planBytes: 10 }, actor: "model" }).ok).toBe(true);
  expect(view(k).awaitingOperator).toBe(true);
  expect(view(k).editable).toBe(false);
  expect(k.health().level).toBe("degraded");
  expect(k.dispatch(ID, { type: "plan.exit", payload: {}, actor: "operator" }).ok).toBe(false);
  expect(k.dispatch(ID, { type: "plan.setDocument", payload: { title: "x" }, actor: "model" }).ok).toBe(false);
});

test("a rejection returns to planning with feedback and a later approval exits plan mode with the return mode", () => {
  const k = planned();
  k.dispatch(ID, { type: "plan.propose", payload: { requestId: "r1", from: "main", planDigest: "d1", planBytes: 10 }, actor: "model" });
  k.dispatch(ID, { type: "plan.respond", payload: { response: { requestId: "r1", approved: false, feedback: "Add tests", at: 5 } }, actor: "operator" });
  expect(state(k).mode).toBe("rejected");
  expect(view(k).feedback).toBe("Add tests");
  expect(view(k).editable).toBe(true);
  k.dispatch(ID, { type: "plan.addStep", payload: { step: step("tests", ["b"]) }, actor: "model" });
  k.dispatch(ID, { type: "plan.propose", payload: { requestId: "r2", from: "main", planDigest: "d2", planBytes: 10 }, actor: "model" });
  k.dispatch(ID, { type: "plan.respond", payload: { response: { requestId: "r2", approved: true, permissionMode: "acceptEdits", planDigest: "d2", at: 6 }, requireDigest: true }, actor: "operator" });
  const s = state(k);
  expect(s.mode).toBe("off");
  expect(s.returnMode).toBe("acceptEdits");
  expect(s.hasExitedBefore).toBe(true);
  expect(s.pendingAttachment?.type).toBe("plan_mode_exit");
  expect(s.pendingApproval?.answered).toBe(true);
});

test("mismatched or digest-mismatched answers do not change the mode and a second answer is ignored", () => {
  const k = planned();
  k.dispatch(ID, { type: "plan.propose", payload: { requestId: "r1", from: "main", planDigest: "d1", planBytes: 10 }, actor: "model" });
  k.dispatch(ID, { type: "plan.respond", payload: { response: { requestId: "other", approved: true, at: 5 } }, actor: "operator" });
  expect(state(k).mode).toBe("awaiting_approval");
  k.dispatch(ID, { type: "plan.respond", payload: { response: { requestId: "r1", approved: true, planDigest: "stale", at: 6 }, requireDigest: true }, actor: "operator" });
  expect(state(k).mode).toBe("awaiting_approval");
  k.dispatch(ID, { type: "plan.respond", payload: { response: { requestId: "r1", approved: false, at: 7 } }, actor: "operator" });
  expect(state(k).mode).toBe("rejected");
  expect(k.dispatch(ID, { type: "plan.respond", payload: { response: { requestId: "r1", approved: true, at: 8 } }, actor: "operator" }).ok).toBe(false);
});

test("without auto exit an approved plan is executed step by step honouring dependencies and completed", () => {
  const k = planned({ DANACO_CODE_CLI_PLAN_AUTO_EXIT_ON_APPROVE: "off" });
  k.dispatch(ID, { type: "plan.propose", payload: { requestId: "r1", from: "main", planDigest: "d", planBytes: 10 }, actor: "model" });
  k.dispatch(ID, { type: "plan.respond", payload: { response: { requestId: "r1", approved: true, at: 5 } }, actor: "operator" });
  expect(state(k).mode).toBe("approved");
  expect(k.dispatch(ID, { type: "plan.complete", payload: null, actor: "model" }).ok).toBe(false);
  expect(k.dispatch(ID, { type: "plan.markStep", payload: { id: "b", status: "in_progress" }, actor: "model" }).ok).toBe(false);
  expect(k.dispatch(ID, { type: "plan.markStep", payload: { id: "a", status: "in_progress" }, actor: "model" }).ok).toBe(true);
  expect(state(k).mode).toBe("executing");
  expect(view(k).currentStepId).toBe("a");
  k.dispatch(ID, { type: "plan.markStep", payload: { id: "a", status: "done" }, actor: "model" });
  k.dispatch(ID, { type: "plan.markStep", payload: { id: "b", status: "skipped" }, actor: "operator" });
  expect(view(k).progress).toBe(1);
  expect(k.dispatch(ID, { type: "plan.complete", payload: null, actor: "model" }).ok).toBe(true);
  expect(state(k).mode).toBe("off");
});

test("when approval is not required a proposal is approved at once and execution can start explicitly", () => {
  const k = planned({ DANACO_CODE_CLI_PLAN_APPROVAL_REQUIRED: "off" });
  k.dispatch(ID, { type: "plan.propose", payload: { requestId: "r1", from: "main", planDigest: "d", planBytes: 10 }, actor: "model" });
  expect(state(k).mode).toBe("approved");
  expect(k.dispatch(ID, { type: "plan.startExecution", payload: null, actor: "model" }).ok).toBe(true);
  expect(state(k).mode).toBe("executing");
  expect(k.dispatch(ID, { type: "plan.startExecution", payload: null, actor: "model" }).ok).toBe(false);
});

test("turn reminders follow the configured gap and recurrence while an armed attachment is pending", () => {
  const k = planned({ DANACO_CODE_CLI_PLAN_TURNS_BETWEEN_REMINDERS: "2", DANACO_CODE_CLI_PLAN_FULL_REMINDER_EVERY: "3" });
  k.dispatch(ID, { type: "plan.consumeAttachment", payload: null, actor: "system" });
  k.dispatch(ID, { type: "plan.turnPassed", payload: null, actor: "system" });
  expect(state(k).pendingAttachment).toBeNull();
  k.dispatch(ID, { type: "plan.turnPassed", payload: null, actor: "system" });
  expect(state(k).pendingAttachment?.reminder).toBe("sparse");
  k.dispatch(ID, { type: "plan.turnPassed", payload: null, actor: "system" });
  k.dispatch(ID, { type: "plan.turnPassed", payload: null, actor: "system" });
  expect(state(k).remindersSent).toBe(2);
  k.dispatch(ID, { type: "plan.consumeAttachment", payload: null, actor: "system" });
  k.dispatch(ID, { type: "plan.turnPassed", payload: null, actor: "system" });
  expect(state(k).pendingAttachment?.reminder).toBe("sparse");
  expect(state(k).remindersSent).toBe(3);
  k.dispatch(ID, { type: "plan.consumeAttachment", payload: null, actor: "system" });
  k.dispatch(ID, { type: "plan.turnPassed", payload: null, actor: "system" });
  k.dispatch(ID, { type: "plan.turnPassed", payload: null, actor: "system" });
  expect(state(k).pendingAttachment?.reminder).toBe("full");
  expect(state(k).remindersSent).toBe(4);
});

test("reset returns to the initial state and snapshot restore round-trips with invariants intact", () => {
  const k = planned();
  const before = state(k);
  const store = createPlanStore({ config: resolvePlanConfig({}), randomWord: () => "x" });
  expect(store.restore(store.snapshot(before))).toEqual(before);
  expect(store.invariants(before).ok).toBe(true);
  k.dispatch(ID, { type: "plan.reset", payload: null, actor: "operator" });
  expect(state(k).mode).toBe("off");
  expect(state(k).document).toBeNull();
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
