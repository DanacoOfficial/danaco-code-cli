// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/workflow/execution.test.ts
// Responsibility:   Testy rdzenia wykonania: budżet całości, zastój i ponowienia, zbieranie wyników, strategie oraz zarządzany agent z clampem i schematem wyjścia.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import {
  BudgetTracker,
  WorkflowBudgetExceededError,
  collectResults,
  createAgentExecutor,
  defaultStallDetector,
  runFanout,
  runManagedAgent,
  runRoundRobin,
  runSequence,
  runWithRestart,
  usageTokens,
} from "@danaco-code-cli/engine/workflow/execution.ts";
import type { AgentExecutorDeps, WorkflowAgentRunner } from "@danaco-code-cli/engine/workflow/execution.ts";
import { SlotPool } from "@danaco-code-cli/engine/workflow/concurrency.ts";
import { makeAgent } from "@danaco-code-cli/engine/workflow/nodes.ts";
import { clampTools, commandAllowed, normalizeBashCommandClamp, normalizeDisallowedTools, parseRule } from "@danaco-code-cli/engine/workflow/tool-clamp.ts";
import { enforceOutputSchema, extractJson, validateOutputSchema } from "@danaco-code-cli/engine/workflow/output-schema.ts";
import type { AgentCompletion } from "@danaco-code-cli/engine/agents/shared-types.ts";

function completion(over: Partial<AgentCompletion> = {}): AgentCompletion {
  return {
    status: "completed",
    childKind: "agent",
    text: "",
    accounting: {
      spent: { tokens: 0, costUsd: 0, toolCalls: 0, wallclockSeconds: 0 },
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, thinkingTokens: 0 },
      toolStats: [],
    },
    canContinueAgent: false,
    ...over,
  };
}

function runnerReturning(result: AgentCompletion, capture?: (request: unknown) => void): WorkflowAgentRunner {
  return {
    run: (request) => {
      if (capture !== undefined) capture(request);
      return Promise.resolve(result);
    },
  };
}

function baseDeps(runner: WorkflowAgentRunner, over: Partial<AgentExecutorDeps> = {}): AgentExecutorDeps {
  return {
    runner,
    budget: new BudgetTracker({}),
    signal: new AbortController().signal,
    stallRestartLimit: 2,
    schemaLimits: { maxChars: 1000, maxNodes: 1000 },
    ...over,
  };
}

test("usageTokens sums input, output, cache-creation and thinking tokens", () => {
  expect(usageTokens({ inputTokens: 1, outputTokens: 2, cacheReadTokens: 100, cacheCreationTokens: 3, thinkingTokens: 4 })).toBe(10);
});

test("the budget tracker stops the workflow on the agent, token and cost caps", () => {
  const byAgents = new BudgetTracker({ agentCount: 1 });
  byAgents.beforeAgent();
  expect(() => byAgents.beforeAgent()).toThrow(WorkflowBudgetExceededError);

  const byTokens = new BudgetTracker({ totalTokens: 5 });
  byTokens.beforeAgent();
  byTokens.charge(completion({ accounting: { ...completion().accounting, usage: { inputTokens: 5, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, thinkingTokens: 0 } } }));
  expect(() => byTokens.beforeAgent()).toThrow(WorkflowBudgetExceededError);

  const byCost = new BudgetTracker({ totalCostUsd: 1 });
  byCost.beforeAgent();
  byCost.charge(completion({ accounting: { ...completion().accounting, spent: { tokens: 0, costUsd: 1, toolCalls: 0, wallclockSeconds: 0 } } }));
  expect(() => byCost.beforeAgent()).toThrow(WorkflowBudgetExceededError);
});

test("runWithRestart retries a stalled agent and gives up at the restart limit", async () => {
  let calls = 0;
  const first = await runWithRestart(async () => {
    calls += 1;
    return calls < 2 ? completion({ status: "stopped" }) : completion({ status: "completed", text: "ok" });
  }, { restartLimit: 3 });
  expect(calls).toBe(2);
  expect(first.completion.status).toBe("completed");
  expect(first.stalls.length).toBe(1);

  let always = 0;
  const gaveUp = await runWithRestart(async () => {
    always += 1;
    return completion({ status: "stopped" });
  }, { restartLimit: 1 });
  expect(always).toBe(2);
  expect(gaveUp.completion.status).toBe("stopped");
  expect(gaveUp.stalls.at(-1)?.restarts).toBe(1);
});

test("the default stall detector classifies stopped and reply-lost completions", () => {
  expect(defaultStallDetector(completion({ status: "stopped" }))).toBe("stalled");
  expect(defaultStallDetector(completion({ status: "failed", error: "the reply was lost" }))).toBe("reply-lost");
  expect(defaultStallDetector(completion({ status: "completed" }))).toBeUndefined();
});

test("collectResults prefers the budget error, then the first failure, else returns values", () => {
  expect(collectResults([{ status: "fulfilled", value: 1 }, { status: "fulfilled", value: 2 }])).toEqual([1, 2]);
  const budget = new WorkflowBudgetExceededError({ tokens: 0, costUsd: 0, agents: 1 }, {});
  expect(() => collectResults([{ status: "rejected", reason: new Error("x") }, { status: "rejected", reason: budget }])).toThrow(WorkflowBudgetExceededError);
  expect(() => collectResults([{ status: "rejected", reason: new Error("boom") }])).toThrow("boom");
});

test("runFanout runs steps through the gate and runSequence threads the previous value", async () => {
  const gate = new SlotPool({ maxConcurrent: 2, staggerMs: 0 });
  const fan = await runFanout([() => Promise.resolve("a"), () => Promise.resolve("b")], gate);
  expect(fan.sort()).toEqual(["a", "b"]);
  const chain = await runSequence<number, number>([1, 2, 3], async (item, previous) => (previous ?? 0) + item);
  expect(chain).toEqual([1, 3, 6]);
});

test("runRoundRobin rotates the steps for the requested number of rounds", async () => {
  const order: string[] = [];
  const steps = ["x", "y"].map((label) => async (previous: string | undefined) => {
    order.push(label + (previous ?? "-"));
    return label;
  });
  const result = await runRoundRobin(steps, 2);
  expect(result).toEqual(["x", "y", "x", "y"]);
  expect(order).toEqual(["x-", "yx", "xy", "yx"]);
});

test("runManagedAgent charges the budget, applies the clamp and fills the structured output", async () => {
  let seen: unknown;
  const runner = runnerReturning(completion({ status: "completed", text: '{"ok":true}' }), (request) => {
    seen = request;
  });
  const result = await runManagedAgent(
    { prompt: "do", tools: ["Bash", "Read"] },
    baseDeps(runner, { clamp: { disallowedTools: ["Bash"] }, outputSchema: { schema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] } } }),
  );
  expect(result.structured).toEqual({ ok: true });
  expect((seen as { tools?: string[] }).tools).toEqual(["Read"]);
  expect((seen as { disallowedTools?: string[] }).disallowedTools).toEqual(["Bash"]);
});

test("runManagedAgent refuses a malformed clamp and a violating output", async () => {
  const runner = runnerReturning(completion({ status: "completed", text: "not json" }));
  await expect(runManagedAgent({ prompt: "p" }, baseDeps(runner, { clamp: { disallowedTools: [""] } }))).rejects.toThrow();
  await expect(
    runManagedAgent({ prompt: "p" }, baseDeps(runner, { outputSchema: { schema: { type: "object", required: ["a"] } } })),
  ).rejects.toThrow();
});

test("createAgentExecutor runs an agent node under the slot pool", async () => {
  const runner = runnerReturning(completion({ status: "completed", text: "node-result" }));
  const gate = new SlotPool({ maxConcurrent: 1, staggerMs: 0 });
  const executor = createAgentExecutor(baseDeps(runner, { gate }));
  const value = await executor.runAgent(makeAgent("label", "executor", "s1", 1, "prompt"));
  expect((value as AgentCompletion).text).toBe("node-result");
});

test("tool clamp normalizes disallowed tools and refuses malformed or inert lists", () => {
  const dedup = normalizeDisallowedTools(["Bash", "Bash", "Read"]);
  expect(dedup.ok && dedup.value).toEqual(["Bash", "Read"]);
  const empty = normalizeDisallowedTools([]);
  expect(empty.ok && empty.value).toBeUndefined();
  expect(normalizeDisallowedTools("Bash").ok).toBe(false);
  expect(normalizeDisallowedTools([" Bash"]).ok).toBe(false);
  const bash = normalizeBashCommandClamp(["Bash(git)"]);
  expect(bash.ok && bash.value).toEqual(["Bash(git)"]);
  expect(normalizeBashCommandClamp(["Read(x)"]).ok).toBe(false);
  expect(normalizeBashCommandClamp(["Bash()"]).ok).toBe(false);
  expect(normalizeBashCommandClamp(undefined).ok).toBe(true);
});

test("clampTools narrows tools and commandAllowed matches the bash prefixes", () => {
  const policy = clampTools({ tools: ["Bash", "Read"] }, { disallowedTools: ["Bash"], bashCommandClamp: ["Bash(git)"] });
  expect(policy.ok && policy.value.tools).toEqual(["Read"]);
  expect(policy.ok && policy.value.disallowedTools).toEqual(["Bash"]);
  expect(policy.ok && policy.value.bashCommandClamp).toEqual(["Bash(git)"]);
  expect(clampTools({}, { disallowedTools: [""] }).ok).toBe(false);
  expect(parseRule("Bare")).toEqual({ toolName: "Bare", ruleContent: undefined });
  expect(commandAllowed("git status", ["Bash(git)"])).toBe(true);
  expect(commandAllowed("rm -rf /", ["Bash(git)"])).toBe(false);
  expect(commandAllowed("anything", undefined)).toBe(true);
});

test("output schema size validation guards the node and character budgets", () => {
  const ok = validateOutputSchema({ schema: { type: "object", properties: { a: { type: "number" } } } }, { maxChars: 1000, maxNodes: 1000 });
  expect(ok.ok).toBe(true);
  const nodes = validateOutputSchema({ schema: { a: { b: { c: 1 } } } }, { maxChars: 1000, maxNodes: 2 });
  expect(nodes.ok === false && nodes.error.code).toBe("workflow_output_schema_nodes");
  const size = validateOutputSchema({ schema: { note: "x".repeat(50) } }, { maxChars: 10, maxNodes: 1000 });
  expect(size.ok === false && size.error.code).toBe("workflow_output_schema_size");
  const circular: Record<string, unknown> = {};
  circular["self"] = circular;
  expect(validateOutputSchema({ schema: circular }, { maxChars: 1000, maxNodes: 1000 }).ok).toBe(true);
});

test("extractJson reads fenced, plain and embedded objects and reports missing json", () => {
  expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
  expect(extractJson('{"b":2}')).toEqual({ b: 2 });
  expect(extractJson('noise before {"c":3} noise after')).toEqual({ c: 3 });
  expect(extractJson("no object here")).toBeUndefined();
});

test("enforceOutputSchema checks required fields, types and strict extras", () => {
  const schema = { schema: { type: "object", properties: { a: { type: "number" } }, required: ["a"] } };
  expect(enforceOutputSchema('{"a":1}', schema).ok).toBe(true);
  expect(enforceOutputSchema('{"a":"text"}', schema).ok).toBe(false);
  expect(enforceOutputSchema("{}", schema).ok).toBe(false);
  expect(enforceOutputSchema("not json", schema).ok).toBe(false);
  const strict = enforceOutputSchema('{"x":1}', { schema: { type: "object" }, strict: true });
  expect(strict.ok).toBe(false);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
