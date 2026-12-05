// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/workflow/workflow-tool.test.ts
// Responsibility:   Testy narzędzia Workflow: uruchomienie zarejestrowanego skryptu, nieznany skrypt, odmowa bramki, przerwanie budżetem całości, ostrzeżenie o rozmiarze oraz przekazanie postępu do widoku.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveConfig } from "@danaco-code-cli/config/index.ts";
import { systemClock } from "@danaco-code-cli/shared/index.ts";
import { ToolError } from "@danaco-code-cli/engine/tools/tool.ts";
import type { PermissionDecision, ToolContext } from "@danaco-code-cli/engine/tools/tool.ts";
import type { ViewModel } from "@danaco-code-cli/engine/view/index.ts";
import { configureWorkflow, resetWorkflow, workflowTool } from "@danaco-code-cli/engine/tools/workflow/workflow-tool.ts";
import type { WorkflowScript } from "@danaco-code-cli/engine/tools/workflow/workflow-tool.ts";
import type { WorkflowAgentRunner } from "@danaco-code-cli/engine/workflow/execution.ts";
import type { AgentCompletion } from "@danaco-code-cli/engine/agents/shared-types.ts";

function completion(usageTokens = 0): AgentCompletion {
  return {
    status: "completed",
    childKind: "agent",
    text: "ok",
    accounting: {
      spent: { tokens: usageTokens, costUsd: 0, toolCalls: 0, wallclockSeconds: 0 },
      usage: { inputTokens: usageTokens, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, thinkingTokens: 0 },
      toolStats: [],
    },
    canContinueAgent: false,
  };
}

const RUNNER: WorkflowAgentRunner = { run: () => Promise.resolve(completion(10)) };

function makeContext(env: Record<string, string>, options: { decision?: PermissionDecision; emitted?: ViewModel[]; dir?: string } = {}): ToolContext {
  return {
    config: resolveConfig({}),
    env,
    clock: systemClock,
    signal: new AbortController().signal,
    cwd: tmpdir(),
    session: { dir: options.dir ?? tmpdir(), id: "workflow-session" },
    emit: (view) => options.emitted?.push(view),
    permission: async () => options.decision ?? { behavior: "allow" },
  };
}

const BASE_ENV: Record<string, string> = { DANACO_CODE_CLI_WORKFLOW_JOURNAL: "false" };

afterEach(() => {
  resetWorkflow();
});

test("the tool runs a registered script and returns a done handle with the result", async () => {
  const script: WorkflowScript = async (api) => {
    api.log("starting");
    return await api.agent("hello");
  };
  configureWorkflow({ scripts: { demo: script }, runner: RUNNER });
  const emitted: ViewModel[] = [];
  const result = await workflowTool.run({ script: "demo" }, makeContext(BASE_ENV, { emitted }));
  const data = result.data as { handle: { status: string }; result: AgentCompletion };
  expect(data.handle.status).toBe("done");
  expect(data.result.text).toBe("ok");
  expect(emitted.length).toBeGreaterThan(0);
});

test("an unknown script name is rejected with not_found", async () => {
  configureWorkflow({ scripts: {}, runner: RUNNER });
  await expect(workflowTool.run({ script: "missing" }, makeContext(BASE_ENV))).rejects.toMatchObject({ code: "not_found" });
});

test("a missing script field and a permission denial are rejected", async () => {
  configureWorkflow({ scripts: { demo: async () => "x" }, runner: RUNNER });
  await expect(workflowTool.run({}, makeContext(BASE_ENV))).rejects.toBeInstanceOf(ToolError);
  await expect(
    workflowTool.run({ script: "demo" }, makeContext(BASE_ENV, { decision: { behavior: "deny", reason: "blocked" } })),
  ).rejects.toMatchObject({ code: "permission" });
});

test("crossing the whole-workflow token budget stops the run", async () => {
  const heavy: WorkflowScript = async (api) => {
    await api.agent("a");
    await api.agent("b");
    return "done";
  };
  configureWorkflow({ scripts: { heavy }, runner: RUNNER });
  const result = await workflowTool.run({ script: "heavy", budgetTokens: 5 }, makeContext(BASE_ENV));
  const data = result.data as { handle: { status: string } };
  expect(data.handle.status).toBe("stopped");
});

test("an oversized input raises a size warning without blocking the run", async () => {
  configureWorkflow({ scripts: { demo: async () => "x" }, runner: RUNNER });
  const env = { ...BASE_ENV, DANACO_CODE_CLI_WORKFLOW_SIZE_WARNING: "16" };
  const result = await workflowTool.run({ script: "demo", params: { note: "a very long parameter value well past the tiny threshold" } }, makeContext(env));
  const data = result.data as { handle: { status: string }; warnings: string[] };
  expect(data.handle.status).toBe("done");
  expect(data.warnings.length).toBe(1);
});

test("a maxConcurrent override outside the allowed range is rejected", async () => {
  configureWorkflow({ scripts: { demo: async () => "x" }, runner: RUNNER });
  await expect(workflowTool.run({ script: "demo", maxConcurrent: 0 }, makeContext(BASE_ENV))).rejects.toMatchObject({ code: "invalid_argument" });
});

test("non-object params and a non-boolean background flag are rejected", async () => {
  configureWorkflow({ scripts: { demo: async () => "x" }, runner: RUNNER });
  await expect(workflowTool.run({ script: "demo", params: "nope" }, makeContext(BASE_ENV))).rejects.toMatchObject({ code: "invalid_argument" });
  await expect(workflowTool.run({ script: "demo", background: "yes" }, makeContext(BASE_ENV))).rejects.toMatchObject({ code: "invalid_argument" });
});

test("without a configured runner agent calls yield a failed completion but the run still finishes", async () => {
  const usesAgent: WorkflowScript = async (api) => api.agent("needs a runner");
  configureWorkflow({ scripts: { usesAgent } });
  const result = await workflowTool.run({ script: "usesAgent" }, makeContext(BASE_ENV));
  const data = result.data as { handle: { status: string }; result: AgentCompletion };
  expect(data.handle.status).toBe("done");
  expect(data.result.status).toBe("failed");
  expect(data.result.error).toContain("runner is not configured");
});

test("with the journal enabled the run writes a journal file in the session directory", async () => {
  const dir = mkdtempSync(join(tmpdir(), "danaco-workflow-tool-"));
  try {
    configureWorkflow({ scripts: { demo: async (api) => api.agent("logged") }, runner: RUNNER });
    const result = await workflowTool.run({ script: "demo" }, makeContext({}, { dir }));
    const data = result.data as { handle: { workflowId: string; status: string } };
    expect(data.handle.status).toBe("done");
    expect(existsSync(join(dir, "workflow"))).toBe(true);
    expect(readdirSync(join(dir, "workflow")).length).toBe(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
