// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/agents/launcher.test.ts
// Responsibility:   Testy funkcji czystych launchera agentów: odwzorowanie parametrów, status końcowy, księgowanie i kształt uchwytu launchera. Ścieżki startu procesu są pokryte testami integracyjnymi agentów w tle.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { readAgentsSettings } from "@danaco-code-cli/engine/tools/agents/config.ts";
import type { AgentsRuntime } from "@danaco-code-cli/engine/tools/agents/common.ts";
import type { AgentStore, AgentRecord, AgentState } from "@danaco-code-cli/engine/tools/agents/store.ts";
import { createAgentLauncher, finalStatus, recordAccounting, resolveRole, resolveType, toCompletion, toStartParameters } from "@danaco-code-cli/engine/tools/agents/launcher.ts";
import type { AgentSpec } from "@danaco-code-cli/engine/agents/types.ts";
import type { AgentToolInput } from "@danaco-code-cli/engine/agents/shared-types.ts";
import type { ToolContext } from "@danaco-code-cli/engine/tools/tool.ts";

function record(overrides: Partial<AgentRecord> = {}): AgentRecord {
  return {
    number: 1, id: "id-1", session: "s", type: "ogolny", model: "", description: "d", task: "t",
    state: "finished", startedAt: "2026-01-01T00:00:00Z", endedAt: null, systemAccount: "a", modelAccount: null,
    workingDirectory: "/work", lastStep: "", result: "", error: "", turns: 0, runnerPid: null, processPid: null,
    role: "", roleName: "", effort: "", maxTurns: 0, budgetUsd: 0, writeScope: [], worktree: false, totalCostUsd: 1.5,
    notify: "finish", resumes: 0, cliSession: "", cliSessionCreated: false, channelKey: "ch", lastRequest: null,
    ...overrides,
  };
}

function runtime(): AgentsRuntime {
  return { settings: readAgentsSettings({}), store: {} as unknown as AgentStore, env: { HOME: "/tmp" } };
}

function spec(overrides: Partial<AgentSpec> = {}): AgentSpec {
  return { role: "general-purpose", modelCode: "inherit", launchMode: "nested", isolation: "process", prompt: "do it", ...overrides };
}

function input(overrides: Partial<AgentToolInput> = {}): AgentToolInput {
  return { prompt: "do it", runMode: "sync", fork: false, isolation: "stdio", ...overrides };
}

test("resolveType keeps a known background type and falls back otherwise", () => {
  const settings = readAgentsSettings({});
  expect(resolveType("rozpoznanie", settings.TYPES, settings.DEFAULT_TYPE)).toBe("rozpoznanie");
  expect(resolveType("general-purpose", settings.TYPES, settings.DEFAULT_TYPE)).toBe(settings.DEFAULT_TYPE);
  expect(resolveType(undefined, settings.TYPES, settings.DEFAULT_TYPE)).toBe(settings.DEFAULT_TYPE);
});

test("resolveRole only accepts the four team roles", () => {
  expect(resolveRole("executor")).toBe("executor");
  expect(resolveRole("general-purpose")).toBe("");
  expect(resolveRole(undefined)).toBe("");
});

test("finalStatus maps terminal states to the completion status", () => {
  expect(finalStatus("error" as AgentState)).toBe("failed");
  expect(finalStatus("stopped" as AgentState)).toBe("stopped");
  expect(finalStatus("ready" as AgentState)).toBe("completed");
  expect(finalStatus("finished" as AgentState)).toBe("completed");
});

test("recordAccounting carries the cost and zero token breakdown", () => {
  const accounting = recordAccounting(record({ totalCostUsd: 2.25 }));
  expect(accounting.spent.costUsd).toBe(2.25);
  expect(accounting.usage.inputTokens).toBe(0);
  expect(accounting.toolStats).toEqual([]);
});

test("toCompletion reports worktree path, error and continuation per state", () => {
  const done = toCompletion(record({ state: "finished", worktree: true, workingDirectory: "/tree" }), "ok", "agent");
  expect(done.status).toBe("completed");
  expect(done.worktreePath).toBe("/tree");
  expect(done.canContinueAgent).toBe(true);
  const failed = toCompletion(record({ state: "error", error: "boom" }), "", "fork");
  expect(failed.status).toBe("failed");
  expect(failed.childKind).toBe("fork");
  expect(failed.error).toBe("boom");
});

test("toStartParameters maps the spec and input onto background parameters", () => {
  const params = toStartParameters(
    spec({ role: "executor", modelCode: "inherit", effort: "high", budget: { costUsd: 3 } }),
    input({ subagentType: "executor", isolation: "worktree", description: "desc", maxTurns: 5 }),
    runtime(),
    "/cwd",
  );
  expect(params.task).toBe("do it");
  expect(params.role).toBe("executor");
  expect(params.model).toBe("");
  expect(params.effort).toBe("high");
  expect(params.budgetUsd).toBe(3);
  expect(params.worktree).toBe(true);
  expect(params.directory).toBe("/cwd");
  expect(params.maxTurns).toBe(5);
});

test("toStartParameters uses the given cwd when the input omits one", () => {
  const params = toStartParameters(spec(), input(), runtime(), "/fallback");
  expect(params.directory).toBe("/fallback");
  expect(params.worktree).toBe(false);
  expect(params.model).toBe("");
});

test("toStartParameters carries the cache ttl of the agent definition only when the spec has one", () => {
  expect(toStartParameters(spec({ cacheTtl: "1h" }), input(), runtime(), "/c").cacheTtl).toBe("1h");
  expect("cacheTtl" in toStartParameters(spec(), input(), runtime(), "/c")).toBe(false);
});

test("createAgentLauncher exposes the launcher port methods", () => {
  const context = { cwd: "/c" } as unknown as ToolContext;
  const launcher = createAgentLauncher(context);
  expect(typeof launcher.launchBackground).toBe("function");
  expect(typeof launcher.runSynchronous).toBe("function");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
