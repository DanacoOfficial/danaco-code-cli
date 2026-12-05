// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/plan/multi-agent.test.ts
// Responsibility:   Testy planowania wieloagentowego: budowa planu dla trzech szablonów, przypadki błędne oraz wykonanie planu na mocku WorkflowScriptApi (gałęzie równoległe, synteza, krytyk).
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { describe, expect, test } from "bun:test";
import {
  buildMultiAgentPlan,
  runMultiAgentPlan,
  branchPrompt,
  branchOptions,
  synthesisPrompt,
  PlanError,
  DEFAULT_PLAN_MAX_TURNS,
  DEFAULT_BRANCH_TURNS,
} from "@danaco-code-cli/engine/plan/multi-agent.ts";
import type { AgentCompletion, PlanBranch, WorkflowScriptApi } from "@danaco-code-cli/engine/agents/shared-types.ts";

/** Buduje wynik agenta o zadanym tekście i statusie. */
function completion(text: string, status: AgentCompletion["status"] = "completed"): AgentCompletion {
  return {
    status,
    childKind: "agent",
    text,
    accounting: {
      spent: { tokens: 0, costUsd: 0, toolCalls: 0, wallclockSeconds: 0 },
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, thinkingTokens: 0 },
      toolStats: [],
    },
    canContinueAgent: false,
  };
}

/** Mock portu WorkflowScriptApi; zapisuje prompty i odpowiada tekstem utworzonym z początku promptu. */
function fakeApi(agentImpl?: (prompt: string) => AgentCompletion): { api: WorkflowScriptApi; prompts: string[] } {
  const prompts: string[] = [];
  const api: WorkflowScriptApi = {
    async agent(prompt) {
      prompts.push(prompt);
      return agentImpl ? agentImpl(prompt) : completion("answer:" + prompt.slice(0, 12));
    },
    async parallel(items, run) {
      return Promise.all(items.map((item) => run(item)));
    },
    async pipeline(items, run) {
      const out: unknown[] = [];
      let previous: unknown;
      for (const item of items) {
        previous = await run(item, previous as never);
        out.push(previous);
      }
      return out as never;
    },
    async phase(_name, run) {
      await run();
    },
    log() {
      return;
    },
  };
  return { api, prompts };
}

describe("buildMultiAgentPlan", () => {
  test("The default template yields three parallel branches, a critic, and the default turn budget.", () => {
    const built = buildMultiAgentPlan({ goal: "Dodać walidację wejścia" });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const plan = built.value;
    expect(plan.template).toBe("three_subagents_with_critique");
    expect(plan.branches.map((branch: PlanBranch) => branch.role)).toEqual(["understand-code", "files-to-change", "risks"]);
    expect(plan.critic?.role).toBe("critic");
    expect(plan.maxTurns).toBe(DEFAULT_PLAN_MAX_TURNS);
    expect(plan.branches[0]!.prompt).toContain("Goal: Dodać walidację wejścia");
    expect(plan.branches[0]!.stopAfterTurns).toBe(4);
  });

  test("simple_plan and visual_plan give one branch and no critic.", () => {
    const simple = buildMultiAgentPlan({ goal: "cel", template: "simple_plan" });
    const visual = buildMultiAgentPlan({ goal: "cel", template: "visual_plan" });
    expect(simple.ok && simple.value.branches.map((b) => b.role)).toEqual(["plan"]);
    expect(simple.ok && simple.value.critic).toBeUndefined();
    expect(visual.ok && visual.value.branches.map((b) => b.role)).toEqual(["visual-plan"]);
    expect(visual.ok && visual.value.critic).toBeUndefined();
  });

  test("An empty or blank goal is a PlanError.", () => {
    const empty = buildMultiAgentPlan({ goal: "   " });
    expect(empty.ok).toBe(false);
    expect(!empty.ok && empty.error).toBeInstanceOf(PlanError);
  });

  test("A supplied model reaches every branch and the critic, and turn budgets are clamped to at least one.", () => {
    const built = buildMultiAgentPlan({ goal: "cel", model: "sonnet-5-5", maxTurns: 0, branchTurns: -3 });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.value.maxTurns).toBe(1);
    expect(built.value.branches.every((branch) => branch.model === "sonnet-5-5")).toBe(true);
    expect(built.value.branches.every((branch) => branch.stopAfterTurns === 1)).toBe(true);
    expect(built.value.critic?.model).toBe("sonnet-5-5");
  });

  test("Non-finite turn budgets fall back to the defaults and fractional ones are floored.", () => {
    const nonFinite = buildMultiAgentPlan({ goal: "cel", maxTurns: Number.NaN, branchTurns: Number.POSITIVE_INFINITY });
    expect(nonFinite.ok).toBe(true);
    if (!nonFinite.ok) return;
    expect(nonFinite.value.maxTurns).toBe(DEFAULT_PLAN_MAX_TURNS);
    expect(nonFinite.value.branches.every((branch) => branch.stopAfterTurns === DEFAULT_BRANCH_TURNS)).toBe(true);
    expect(nonFinite.value.critic?.stopAfterTurns).toBe(DEFAULT_BRANCH_TURNS);
    const fractional = buildMultiAgentPlan({ goal: "cel", maxTurns: 7.9, branchTurns: 2.5 });
    expect(fractional.ok && fractional.value.maxTurns).toBe(7);
    expect(fractional.ok && fractional.value.branches.every((branch) => branch.stopAfterTurns === 2)).toBe(true);
  });
});

describe("helpers", () => {
  test("branchPrompt appends the goal and branchOptions forwards only a defined model.", () => {
    expect(branchPrompt("Lead sentence.", "the goal")).toBe("Lead sentence.\n\nGoal: the goal");
    expect(branchOptions({ role: "r", prompt: "p" })).toEqual({});
    expect(branchOptions({ role: "r", prompt: "p", model: "m" })).toEqual({ model: "m" });
  });

  test("synthesisPrompt lists every branch under its role heading.", () => {
    const text = synthesisPrompt([
      { role: "a", text: "A text", status: "completed" },
      { role: "b", text: "B text", status: "failed" },
    ]);
    expect(text).toContain("## a\nA text");
    expect(text).toContain("## b\nB text");
  });
});

describe("runMultiAgentPlan", () => {
  test("It runs the branches in parallel, synthesizes once, and runs the critic over the synthesis.", async () => {
    const { api, prompts } = fakeApi((prompt) => completion(prompt.startsWith("Critique") ? "critic-done" : prompt.startsWith("Synthesize") ? "synthesis-done" : "branch-done"));
    const built = buildMultiAgentPlan({ goal: "cel" });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const result = await runMultiAgentPlan(built.value, api);
    expect(result.branches.map((branch) => branch.role)).toEqual(["understand-code", "files-to-change", "risks"]);
    expect(result.branches.every((branch) => branch.text === "branch-done")).toBe(true);
    expect(result.synthesis).toBe("synthesis-done");
    expect(result.critique).toBe("critic-done");
    expect(prompts).toHaveLength(5);
    expect(prompts[4]).toContain("## plan\nsynthesis-done");
  });

  test("Without a critic the result has no critique and runs one fewer agent, and branch status is kept.", async () => {
    const { api, prompts } = fakeApi((prompt) => completion(prompt.startsWith("Synthesize") ? "synthesis" : "branch", prompt.startsWith("Synthesize") ? "completed" : "stopped"));
    const built = buildMultiAgentPlan({ goal: "cel", template: "simple_plan" });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const result = await runMultiAgentPlan(built.value, api);
    expect(result.critique).toBeUndefined();
    expect(result.branches[0]!.status).toBe("stopped");
    expect(prompts).toHaveLength(2);
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
