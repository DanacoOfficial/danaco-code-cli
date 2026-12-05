// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/plan/ultraplan.test.ts
// Responsibility:   Testy trybu ultraplan: budowa układu z ograniczeniem liczby kontekstów, tryb teleport, przypadki błędne oraz wykonanie i scalenie na mocku WorkflowScriptApi.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { describe, expect, test } from "bun:test";
import {
  buildUltraplan,
  runUltraplan,
  contextPrompt,
  mergePrompt,
  ULTRAPLAN_MAX_CONTEXTS,
  ULTRAPLAN_MAX_TURNS,
  DEFAULT_CONTEXT_TURNS,
} from "@danaco-code-cli/engine/plan/ultraplan.ts";
import { PlanError } from "@danaco-code-cli/engine/plan/multi-agent.ts";
import type { AgentCompletion, WorkflowScriptApi } from "@danaco-code-cli/engine/agents/shared-types.ts";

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

/** Mock portu WorkflowScriptApi; zapisuje prompty i domyślnie odpowiada tekstem "done". */
function fakeApi(agentImpl?: (prompt: string) => AgentCompletion): { api: WorkflowScriptApi; prompts: string[] } {
  const prompts: string[] = [];
  const api: WorkflowScriptApi = {
    async agent(prompt) {
      prompts.push(prompt);
      return agentImpl ? agentImpl(prompt) : completion("done");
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

describe("buildUltraplan", () => {
  test("The default request yields the default number of contexts with the fixed turn budget.", () => {
    const built = buildUltraplan({ goal: "Zbudować moduł", parallelContexts: 3, teleport: false });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.value.contexts.map((branch) => branch.role)).toEqual(["context-1", "context-2", "context-3"]);
    expect(built.value.maxTurns).toBe(ULTRAPLAN_MAX_TURNS);
    expect(built.value.contexts.every((branch) => branch.stopAfterTurns === DEFAULT_CONTEXT_TURNS)).toBe(true);
    expect(built.value.contexts[0]!.prompt).toContain("Goal: Zbudować moduł");
  });

  test("The context count is clamped to [1, ULTRAPLAN_MAX_CONTEXTS].", () => {
    const high = buildUltraplan({ goal: "cel", parallelContexts: 100, teleport: false });
    const low = buildUltraplan({ goal: "cel", parallelContexts: 0, teleport: false });
    expect(high.ok && high.value.contexts).toHaveLength(ULTRAPLAN_MAX_CONTEXTS);
    expect(low.ok && low.value.contexts).toHaveLength(1);
  });

  test("A non-finite context count falls back to the default and an empty goal is a PlanError.", () => {
    const fallback = buildUltraplan({ goal: "cel", parallelContexts: Number.NaN, teleport: false });
    expect(fallback.ok && fallback.value.contexts).toHaveLength(3);
    const empty = buildUltraplan({ goal: "  ", parallelContexts: 2, teleport: true });
    expect(empty.ok).toBe(false);
    expect(!empty.ok && empty.error).toBeInstanceOf(PlanError);
  });

  test("Teleport mode adds the portability note to every context prompt.", () => {
    const built = buildUltraplan({ goal: "cel", parallelContexts: 2, teleport: true });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.value.teleport).toBe(true);
    expect(built.value.contexts.every((branch) => branch.prompt.includes("Teleport mode"))).toBe(true);
  });
});

describe("helpers", () => {
  test("contextPrompt numbers the aspect and omits the teleport note when disabled.", () => {
    const plain = contextPrompt(0, 3, false, "the goal");
    expect(plain).toContain("Plan aspect 1 of 3");
    expect(plain).not.toContain("Teleport mode");
    expect(contextPrompt(1, 3, true, "g")).toContain("Teleport mode");
  });

  test("mergePrompt lists each context and the goal.", () => {
    const text = mergePrompt("the goal", [
      { role: "context-1", text: "one", status: "completed" },
      { role: "context-2", text: "two", status: "completed" },
    ]);
    expect(text).toContain("Goal: the goal");
    expect(text).toContain("## context-1\none");
    expect(text).toContain("## context-2\ntwo");
  });
});

describe("runUltraplan", () => {
  test("It runs every context in parallel and merges them with one extra agent call.", async () => {
    const { api, prompts } = fakeApi((prompt) => completion(prompt.startsWith("Merge") ? "merged-plan" : "context-done", "completed"));
    const built = buildUltraplan({ goal: "cel", parallelContexts: 3, teleport: true });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const result = await runUltraplan(built.value, api);
    expect(result.contexts).toHaveLength(3);
    expect(result.contexts.every((context) => context.text === "context-done")).toBe(true);
    expect(result.merged).toBe("merged-plan");
    expect(result.teleport).toBe(true);
    expect(prompts).toHaveLength(4);
    expect(prompts[3]).toContain("Merge these parallel planning contexts");
  });

  test("Context status from the agent is preserved in the result.", async () => {
    const { api } = fakeApi((prompt) => completion("x", prompt.startsWith("Merge") ? "completed" : "failed"));
    const built = buildUltraplan({ goal: "cel", parallelContexts: 1, teleport: false });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const result = await runUltraplan(built.value, api);
    expect(result.contexts[0]!.status).toBe("failed");
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
