// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/workflow/script-runtime.test.ts
// Responsibility:   Testy runtime skryptu workflow: agent z journalem, wznowienie z pamięci, parallel i pipeline, przerwanie budżetem, zawężenie narzędzi oraz wzorce jakości dostępne w skrypcie.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { ScriptRuntime } from "@danaco-code-cli/engine/tools/workflow/script-runtime.ts";
import type { ScriptRuntimeDeps, WorkflowProgress } from "@danaco-code-cli/engine/tools/workflow/script-runtime.ts";
import { MemoryJournal } from "@danaco-code-cli/engine/tools/workflow/journal.ts";
import { SlotPool } from "@danaco-code-cli/engine/workflow/concurrency.ts";
import { BudgetTracker, WorkflowBudgetExceededError } from "@danaco-code-cli/engine/workflow/execution.ts";
import type { WorkflowAgentRunner } from "@danaco-code-cli/engine/workflow/execution.ts";
import type { AgentCompletion, WorkflowBudget } from "@danaco-code-cli/engine/agents/shared-types.ts";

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

interface Harness {
  runtime: ScriptRuntime;
  journal: MemoryJournal;
  requests: unknown[];
  progress: WorkflowProgress[];
  calls: () => number;
}

function harness(options: { runner?: WorkflowAgentRunner; budget?: WorkflowBudget; resumeResults?: Map<number, unknown> } = {}): Harness {
  const journal = new MemoryJournal();
  const requests: unknown[] = [];
  const progress: WorkflowProgress[] = [];
  let count = 0;
  const runner: WorkflowAgentRunner = options.runner ?? {
    run: (request) => {
      count += 1;
      requests.push(request);
      return Promise.resolve(completion({ text: "run-" + count }));
    },
  };
  const deps: ScriptRuntimeDeps = {
    runner,
    gate: new SlotPool({ maxConcurrent: 2, staggerMs: 0 }),
    journal,
    budget: new BudgetTracker(options.budget ?? {}),
    signal: new AbortController().signal,
    stallRestartLimit: 1,
    schemaLimits: { maxChars: 1000, maxNodes: 1000 },
    resume: { results: options.resumeResults ?? new Map<number, unknown>(), failed: new Set<number>() },
    onProgress: (event) => progress.push(event),
  };
  return { runtime: new ScriptRuntime(deps), journal, requests, progress, calls: () => count };
}

test("agent runs the runner, journals the result and reports the agent count", async () => {
  const h = harness();
  const result = await h.runtime.agent("do the thing");
  expect(result.text).toBe("run-1");
  expect(h.runtime.getAgentCount()).toBe(1);
  const entries = await h.journal.completed();
  expect(entries.map((entry) => entry.status)).toEqual(["started", "completed"]);
});

test("a journaled call is replayed from the resume state without invoking the runner again", async () => {
  const cached = completion({ text: "cached" });
  const h = harness({ resumeResults: new Map<number, unknown>([[1, cached]]) });
  const first = await h.runtime.agent("call one");
  const second = await h.runtime.agent("call two");
  expect(first.text).toBe("cached");
  expect(second.text).toBe("run-1");
  expect(h.calls()).toBe(1);
});

test("parallel maps items through the runner and pipeline threads the previous result", async () => {
  const h = harness();
  const fanned = await h.runtime.parallel([10, 20], async (item) => {
    const done = await h.runtime.agent("item " + item);
    return done.text + ":" + item;
  });
  expect(fanned.length).toBe(2);
  const chain = await h.runtime.pipeline<number, number>([1, 2, 3], async (item, previous) => (previous ?? 0) + item);
  expect(chain).toEqual([1, 3, 6]);
});

test("the whole workflow stops once the token budget is crossed", async () => {
  const runner: WorkflowAgentRunner = {
    run: () =>
      Promise.resolve(
        completion({ accounting: { ...completion().accounting, usage: { inputTokens: 10, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, thinkingTokens: 0 } } }),
      ),
  };
  const h = harness({ runner, budget: { totalTokens: 5 } });
  await h.runtime.agent("first");
  await expect(h.runtime.agent("second")).rejects.toThrow(WorkflowBudgetExceededError);
});

test("a per-call clamp narrows the tool set passed to the runner", async () => {
  const h = harness();
  await h.runtime.agent("clamped", { tools: ["Bash", "Read"], clamp: { disallowedTools: ["Bash"] } });
  expect((h.requests[0] as { tools?: string[] }).tools).toEqual(["Read"]);
});

test("phase and log emit progress events", async () => {
  const h = harness();
  await h.runtime.phase("analysis", async () => {
    h.runtime.log("looking around");
  });
  expect(h.progress).toEqual([
    { kind: "phase", message: "analysis", index: 1 },
    { kind: "log", message: "looking around" },
  ]);
});

test("the quality patterns judge an agent result through a panel", async () => {
  const runner: WorkflowAgentRunner = { run: () => Promise.resolve(completion({ text: "I approve this result" })) };
  const h = harness({ runner });
  const judge = h.runtime.agentJudge("Review the output.");
  const approved = await h.runtime.judgePanel("candidate", [judge, judge], 2);
  expect(approved).toBe(true);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
