// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/workflow/builtin-scripts.test.ts
// Responsibility:   Testy wbudowanych skryptów workflow: fan-out, pipeline i wzorzec trzech wariantów z krytyką, walidacja parametrów, ograniczanie liczby wariantów oraz osiągalność przez narzędzie Workflow end-to-end.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { tmpdir } from "node:os";
import { resolveConfig } from "@danaco-code-cli/config/index.ts";
import { systemClock } from "@danaco-code-cli/shared/index.ts";
import type { PermissionDecision, ToolContext } from "@danaco-code-cli/engine/tools/tool.ts";
import { builtinWorkflowScripts, clampVariants, optSchema, requireStringList, summarize } from "@danaco-code-cli/engine/tools/workflow/builtin-scripts.ts";
import { configureWorkflow, resetWorkflow, workflowTool } from "@danaco-code-cli/engine/tools/workflow/workflow-tool.ts";
import type { WorkflowAgentRunner } from "@danaco-code-cli/engine/workflow/execution.ts";
import type { AgentCompletion, WorkflowScriptApi } from "@danaco-code-cli/engine/agents/shared-types.ts";

function completion(text: string): AgentCompletion {
  return {
    status: "completed",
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

function fakeApi(prompts: string[], phases: string[]): WorkflowScriptApi {
  let counter = 0;
  return {
    agent: async (prompt) => {
      counter += 1;
      prompts.push(prompt);
      return completion("resp-" + String(counter));
    },
    parallel: async (items, run) => Promise.all(items.map((item) => run(item))),
    pipeline: async (items, run) => {
      const out: unknown[] = [];
      let previous: unknown;
      for (const item of items) {
        previous = await run(item, previous as never);
        out.push(previous);
      }
      return out as never;
    },
    phase: async (name, run) => {
      phases.push(name);
      await run();
    },
    log: () => {},
  };
}

const scripts = builtinWorkflowScripts();

function script(name: string): (api: WorkflowScriptApi, params: Record<string, unknown>) => Promise<unknown> {
  const found = scripts[name];
  if (found === undefined) throw new Error("unknown built-in script " + name);
  return found;
}

test("requireStringList rejects empty, non-array and blank entries", () => {
  expect(requireStringList(["a", " b "], "x")).toEqual(["a", "b"]);
  expect(() => requireStringList([], "x")).toThrow();
  expect(() => requireStringList("a", "x")).toThrow();
  expect(() => requireStringList(["a", ""], "x")).toThrow();
});

test("clampVariants defaults to 3 and bounds between 2 and 6", () => {
  expect(clampVariants(undefined)).toBe(3);
  expect(clampVariants(1)).toBe(2);
  expect(clampVariants(9)).toBe(6);
  expect(clampVariants(4)).toBe(4);
});

test("optSchema wraps bare and {schema} forms and skips non-objects", () => {
  expect(optSchema(undefined)).toBeUndefined();
  expect(optSchema({ required: ["a"] })).toEqual({ schema: { required: ["a"] }, strict: false });
  expect(optSchema({ schema: { required: ["a"] }, strict: true })).toEqual({ schema: { required: ["a"] }, strict: true });
});

test("summarize keeps status, text and structured", () => {
  const base = completion("hi");
  expect(summarize(base)).toEqual({ status: "completed", text: "hi" });
  expect(summarize({ ...base, structured: { a: 1 } }).structured).toEqual({ a: 1 });
});

test("fanout runs one agent per prompt and returns ordered summaries", async () => {
  const prompts: string[] = [];
  const api = fakeApi(prompts, []);
  const result = (await script("fanout")(api, { prompts: ["alpha", "beta"] })) as { count: number; results: unknown[] };
  expect(result.count).toBe(2);
  expect(prompts).toEqual(["alpha", "beta"]);
  await expect(script("fanout")(api, {})).rejects.toThrow();
});

test("pipeline threads the previous result into the next prompt", async () => {
  const prompts: string[] = [];
  const api = fakeApi(prompts, []);
  const result = (await script("pipeline")(api, { steps: ["one", "two"] })) as { steps: unknown[]; final: { text: string } };
  expect(result.steps.length).toBe(2);
  expect(prompts[0]).toBe("one");
  expect(prompts[1]).toContain("Previous step result:");
  expect(result.final.text).toBe("resp-2");
});

test("critique produces drafts then a verdict across two phases", async () => {
  const prompts: string[] = [];
  const phases: string[] = [];
  const api = fakeApi(prompts, phases);
  const result = (await script("critique")(api, { prompt: "build X", variants: 2 })) as { variants: number; drafts: unknown[]; verdict: { text: string } };
  expect(result.variants).toBe(2);
  expect(result.drafts.length).toBe(2);
  expect(phases).toEqual(["draft", "critique"]);
  expect(result.verdict.text).toBe("resp-3");
  await expect(script("critique")(api, {})).rejects.toThrow();
});

function makeContext(decision?: PermissionDecision): ToolContext {
  return {
    config: resolveConfig({}),
    env: { DANACO_CODE_CLI_WORKFLOW_JOURNAL: "false" },
    clock: systemClock,
    signal: new AbortController().signal,
    cwd: tmpdir(),
    session: { dir: tmpdir(), id: "builtin-scripts-session" },
    emit: () => {},
    permission: async () => decision ?? { behavior: "allow" },
  };
}

const RUNNER: WorkflowAgentRunner = { run: () => Promise.resolve(completion("agent-ok")) };

afterEach(() => {
  resetWorkflow();
});

test("the Workflow tool reaches a built-in script end-to-end", async () => {
  configureWorkflow({ scripts: builtinWorkflowScripts(), runner: RUNNER });
  const result = await workflowTool.run({ script: "fanout", params: { prompts: ["a", "b"] } }, makeContext());
  const data = result.data as { handle: { status: string }; result: { count: number } };
  expect(data.handle.status).toBe("done");
  expect(data.result.count).toBe(2);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
