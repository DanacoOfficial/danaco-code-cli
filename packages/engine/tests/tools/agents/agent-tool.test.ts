// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/agents/agent-tool.test.ts
// Responsibility:   Testy narzędzia Agent: parsowanie wejścia, budowa specyfikacji, bramka spawnu, schemat wyjścia, limity oraz wykonanie w trybie synchronicznym i w tle. Obejmują też księgowanie zużycia.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  agentTool,
  applyGate,
  applyOutputSchema,
  buildSpec,
  composePrompt,
  enforceLimits,
  extractJson,
  parseBudget,
  parseOutputSchema,
  readAgentToolInput,
  resolveDefinition,
  resolveModel,
  runAgent,
} from "@danaco-code-cli/engine/tools/agents/agent-tool.ts";
import type { AgentToolDeps } from "@danaco-code-cli/engine/tools/agents/agent-tool.ts";
import type { AgentDefinition, DefinitionRegistry } from "@danaco-code-cli/engine/agents/shared-types.ts";
import { addUsage, billableTokens, buildAccounting, emptyAccounting, emptyUsage, mergeToolStats, recordToolCall } from "@danaco-code-cli/engine/tools/agents/accounting.ts";
import { readAgentToolLimits } from "@danaco-code-cli/engine/tools/agents/limits.ts";
import { emptySpent } from "@danaco-code-cli/engine/agents/budget.ts";
import { applyEnv, currentSettings, makeContext, makeTestEnv } from "./helpers.ts";
import type { AgentsTestEnv } from "./helpers.ts";
import type { AgentSpec } from "@danaco-code-cli/engine/agents/types.ts";
import type { AgentCompletion, AgentLauncher, AgentToolInput } from "@danaco-code-cli/engine/agents/shared-types.ts";
import type { SpawnGate } from "@danaco-code-cli/engine/agents/shared-types.ts";

const PROMPT = "Inspect the repository tests and report the findings.";

let active: AgentsTestEnv;

beforeEach(() => {
  active = makeTestEnv();
});

afterEach(() => {
  active.cleanup();
});

function completion(text: string, status: AgentCompletion["status"] = "completed"): AgentCompletion {
  return { status, childKind: "agent", text, accounting: emptyAccounting(), canContinueAgent: true };
}

function makeLauncher(result?: AgentCompletion): { launcher: AgentLauncher; calls: { background: number; sync: number; spec: AgentSpec | undefined } } {
  const calls: { background: number; sync: number; spec: AgentSpec | undefined } = { background: 0, sync: 0, spec: undefined };
  const launcher: AgentLauncher = {
    launchBackground: async (spec) => { calls.background += 1; calls.spec = spec; return { agentId: "ag-1", number: 7 }; },
    runSynchronous: async (spec) => { calls.sync += 1; calls.spec = spec; return result ?? completion("{\"ok\":true}"); },
  };
  return { launcher, calls };
}

function depsOf(launcher: AgentLauncher, spawnGate?: SpawnGate): AgentToolDeps {
  return spawnGate === undefined ? { launcher: () => launcher } : { launcher: () => launcher, spawnGate };
}

test("parseBudget accepts numeric limits and rejects bad shapes", () => {
  expect(parseBudget(undefined)).toBeUndefined();
  expect(parseBudget({ tokens: 10, costUsd: 1.5 })).toEqual({ tokens: 10, costUsd: 1.5 });
  expect(() => parseBudget([])).toThrow();
  expect(() => parseBudget({ tokens: -1 })).toThrow();
});

test("parseOutputSchema unwraps both the wrapped and bare forms", () => {
  expect(parseOutputSchema(undefined)).toBeUndefined();
  expect(parseOutputSchema({ schema: { required: ["a"] }, strict: true })).toEqual({ schema: { required: ["a"] }, strict: true });
  expect(parseOutputSchema({ required: ["a"] })).toEqual({ schema: { required: ["a"] }, strict: false });
  expect(() => parseOutputSchema("x")).toThrow();
});

test("resolveModel prefers a forced model, then the request, then the default", () => {
  const settings = currentSettings();
  const input: AgentToolInput = { prompt: PROMPT, runMode: "sync", fork: false, isolation: "stdio", cwd: "/tmp", model: "sonnet" };
  const noModel: AgentToolInput = { prompt: PROMPT, runMode: "sync", fork: false, isolation: "stdio", cwd: "/tmp" };
  expect(resolveModel(input, readAgentToolLimits({ DANACO_CODE_CLI_AGENT_MODEL_FORCE: "opus" }), settings)).toBe("opus");
  expect(resolveModel(input, readAgentToolLimits({}), settings)).toBe("sonnet");
  expect(resolveModel(noModel, readAgentToolLimits({}), settings)).toBe(settings.DEFAULT_MODEL || "inherit");
  expect(resolveModel(noModel, readAgentToolLimits({}), { ...settings, DEFAULT_MODEL: "haiku" })).toBe("haiku");
});

test("readAgentToolInput parses an explicit write scope", () => {
  const settings = currentSettings();
  const context = makeContext("scope");
  const parsed = readAgentToolInput({ prompt: PROMPT, write_scope: ["/project/src", " /project/tests "] }, context, settings, readAgentToolLimits({}));
  expect(parsed.writeScope).toEqual(["/project/src", "/project/tests"]);
  expect(() => readAgentToolInput({ prompt: PROMPT, write_scope: ["ok", 5] }, context, settings, readAgentToolLimits({}))).toThrow();
});

test("extractJson reads plain, fenced and embedded JSON and rejects noise", () => {
  expect(extractJson("{\"a\":1}")).toEqual({ a: 1 });
  expect(extractJson("```json\n{\"a\":2}\n```")).toEqual({ a: 2 });
  expect(extractJson("prefix {\"a\":3} suffix")).toEqual({ a: 3 });
  expect(extractJson("no json here")).toBeUndefined();
});

test("applyOutputSchema validates required keys", () => {
  expect(applyOutputSchema(completion("{}"), undefined)).toEqual({});
  const ok = applyOutputSchema(completion("{\"a\":1}"), { schema: { required: ["a"] } });
  expect(ok.structured).toEqual({ a: 1 });
  const missing = applyOutputSchema(completion("{\"b\":1}"), { schema: { required: ["a"] } });
  expect(missing.note).toContain("missing required keys");
  const bad = applyOutputSchema(completion("not json"), { schema: {} });
  expect(bad.note).toContain("did not contain JSON");
});

test("readAgentToolInput applies the default background mode and overrides", () => {
  const settings = currentSettings();
  const context = makeContext("read-input");
  const base = readAgentToolInput({ prompt: PROMPT }, context, settings, readAgentToolLimits({}));
  expect(base.runMode).toBe("background");
  expect(base.isolation).toBe("stdio");
  expect(base.fork).toBe(false);
  const sync = readAgentToolInput({ prompt: PROMPT, run_in_background: false, fork: true, effort: "lower", subagent_type: "Explore" }, context, settings, readAgentToolLimits({}));
  expect(sync.runMode).toBe("sync");
  expect(sync.fork).toBe(true);
  expect(sync.effort).toBe("lower");
  expect(sync.subagentType).toBe("Explore");
});

test("buildSpec produces a nested spec and a fork spec", () => {
  const settings = currentSettings();
  const input: AgentToolInput = { prompt: PROMPT, runMode: "sync", fork: false, isolation: "stdio", cwd: "/tmp", effort: "higher" };
  const nested = buildSpec(input, readAgentToolLimits({}), settings, "medium");
  expect(nested.launchMode).toBe("nested");
  expect(nested.effort).toBe("high");
  const forked = buildSpec({ ...input, fork: true }, readAgentToolLimits({}), settings, "medium");
  expect(forked.launchMode).toBe("fork");
  expect(forked.isolation).toBe("inherit");
});

test("buildSpec refuses a fork when forks are disabled", () => {
  const settings = currentSettings();
  const input: AgentToolInput = { prompt: PROMPT, runMode: "sync", fork: true, isolation: "stdio", cwd: "/tmp" };
  expect(() => buildSpec(input, readAgentToolLimits({ DANACO_CODE_CLI_AGENT_FORK_ENABLE: "false" }), settings, "medium")).toThrow();
});

test("applyGate passes through, rewrites or denies", () => {
  const spec: AgentSpec = { role: "general-purpose", modelCode: "inherit", launchMode: "nested", isolation: "process", prompt: PROMPT };
  expect(applyGate(spec, undefined)).toBe(spec);
  const rewrite: SpawnGate = { evaluate: (incoming) => ({ type: "spawn", spec: { ...incoming, role: "changed" }, rewritten: ["role"] }) };
  expect(applyGate(spec, rewrite).role).toBe("changed");
  const deny: SpawnGate = { evaluate: () => ({ type: "deny", reason: "blocked" }) };
  expect(() => applyGate(spec, deny)).toThrow();
});

test("enforceLimits stops a background agent from nesting deeper", () => {
  applyEnv({ DANACO_SUBAGENT: "1" });
  const context = makeContext("nest");
  expect(() => enforceLimits(context, readAgentToolLimits(context.env))).toThrow();
});

test("runAgent launches a background agent by default", async () => {
  const { launcher, calls } = makeLauncher();
  const context = makeContext("bg");
  const result = await runAgent({ prompt: PROMPT }, context, depsOf(launcher));
  expect(calls.background).toBe(1);
  const data = result.data as { number: number };
  expect(data.number).toBe(7);
});

test("runAgent runs synchronously and returns the completion", async () => {
  const { launcher, calls } = makeLauncher(completion("done", "completed"));
  const context = makeContext("sync");
  const result = await runAgent({ prompt: PROMPT, run_in_background: false }, context, depsOf(launcher));
  expect(calls.sync).toBe(1);
  expect(result.isError).toBe(false);
  expect(result.text).toContain("done");
});

test("runAgent marks a failed synchronous result as an error", async () => {
  const { launcher } = makeLauncher(completion("broke", "failed"));
  const context = makeContext("sync-fail");
  const result = await runAgent({ prompt: PROMPT, run_in_background: false }, context, depsOf(launcher));
  expect(result.isError).toBe(true);
});

test("runAgent attaches structured output when a schema is given", async () => {
  const { launcher } = makeLauncher(completion("{\"result\":\"x\"}", "completed"));
  const context = makeContext("schema");
  const result = await runAgent({ prompt: PROMPT, run_in_background: false, output_schema: { required: ["result"] } }, context, depsOf(launcher));
  const data = result.data as { structured?: unknown };
  expect(data.structured).toEqual({ result: "x" });
});

test("runAgent rejects remote isolation when no remote resource exists", async () => {
  const { launcher } = makeLauncher();
  const context = makeContext("remote");
  await expect(runAgent({ prompt: PROMPT, isolation: "remote" }, context, depsOf(launcher))).rejects.toThrow();
});

test("runAgent refuses without permission", async () => {
  const { launcher } = makeLauncher();
  const context = makeContext("deny", { decision: { behavior: "deny", reason: "blocked" } });
  await expect(runAgent({ prompt: PROMPT }, context, depsOf(launcher))).rejects.toThrow();
});

test("agentTool exposes the Agent schema", () => {
  const tool = agentTool(currentSettings(), depsOf(makeLauncher().launcher));
  expect(tool.name).toBe("Agent");
  expect(tool.sideEffects).toBe("exec");
  expect(tool.inputSchema.required).toEqual(["prompt"]);
  expect(tool.inputSchema.properties["isolation"]?.enum).toEqual(["stdio", "worktree", "remote"]);
});

test("the tool run entrypoint dispatches to the launcher", async () => {
  const { launcher, calls } = makeLauncher();
  const tool = agentTool(currentSettings(), depsOf(launcher));
  const context = makeContext("entrypoint");
  await tool.run({ prompt: PROMPT }, context);
  expect(calls.background).toBe(1);
});

test("accounting aggregates usage, tool stats and the final record", () => {
  const usage = addUsage(emptyUsage(), { inputTokens: 10, outputTokens: 5, cacheReadTokens: 2, thinkingTokens: 3 });
  expect(billableTokens(usage)).toBe(17);
  let stats = recordToolCall([], "Read", true, 5);
  stats = recordToolCall(stats, "Read", false, 7);
  expect(stats[0]).toEqual({ tool: "Read", calls: 2, failures: 1, durationMs: 12 });
  const merged = mergeToolStats(stats, [{ tool: "Read", calls: 1, failures: 0, durationMs: 1 }, { tool: "Edit", calls: 1, failures: 0, durationMs: 2 }]);
  expect(merged.find((item) => item.tool === "Read")?.calls).toBe(3);
  expect(merged.find((item) => item.tool === "Edit")?.calls).toBe(1);
  const accounting = buildAccounting(emptySpent(), usage, stats);
  expect(accounting.usage).toEqual(usage);
  expect(emptyAccounting().toolStats).toEqual([]);
});

function fakeRegistry(definitions: AgentDefinition[]): DefinitionRegistry {
  const byName = new Map(definitions.map((definition) => [definition.name, definition]));
  return { resolve: (name) => byName.get(name), list: () => definitions, builtinsEnabled: () => true };
}

const REVIEWER: AgentDefinition = {
  name: "Reviewer",
  description: "Reviews code for defects",
  source: "project",
  model: "opus",
  effort: "high",
  cacheTtl: "1h",
  disallowedTools: ["Write", "Edit"],
  prompt: "You are the Reviewer. Do not modify files.",
};

test("composePrompt prefixes the definition prompt and keeps the task", () => {
  expect(composePrompt(undefined, "task")).toBe("task");
  const composed = composePrompt(REVIEWER, "review file.ts");
  expect(composed).toContain("You are the Reviewer");
  expect(composed).toContain("review file.ts");
});

test("resolveDefinition resolves a known type and ignores unknown ones", () => {
  const registry = fakeRegistry([REVIEWER]);
  expect(resolveDefinition(registry, "Reviewer")?.name).toBe("Reviewer");
  expect(resolveDefinition(registry, "nope")).toBeUndefined();
  expect(resolveDefinition(undefined, "Reviewer")).toBeUndefined();
  expect(resolveDefinition(registry, undefined)).toBeUndefined();
});

test("buildSpec merges a definition into the spec", () => {
  const settings = currentSettings();
  const input: AgentToolInput = { prompt: PROMPT, runMode: "sync", fork: false, isolation: "stdio", cwd: "/tmp", subagentType: "Reviewer" };
  const spec = buildSpec(input, readAgentToolLimits({}), settings, "medium", REVIEWER);
  expect(spec.role).toBe("Reviewer");
  expect(spec.modelCode).toBe("opus");
  expect(spec.effort).toBe("high");
  expect(spec.disallowedTools).toEqual(["Write", "Edit"]);
  expect(spec.whenToUse).toBe("Reviews code for defects");
  expect(spec.prompt).toContain("You are the Reviewer");
});

test("buildSpec honours an explicit model and effort over the definition", () => {
  const settings = currentSettings();
  const input: AgentToolInput = { prompt: PROMPT, runMode: "sync", fork: false, isolation: "stdio", cwd: "/tmp", subagentType: "Reviewer", model: "sonnet", effort: "low" };
  const spec = buildSpec(input, readAgentToolLimits({}), settings, "medium", REVIEWER);
  expect(spec.modelCode).toBe("sonnet");
  expect(spec.effort).toBe("low");
});

test("buildSpec fork from a definition keeps the definition disallowedTools", () => {
  const settings = currentSettings();
  const input: AgentToolInput = { prompt: PROMPT, runMode: "sync", fork: true, isolation: "stdio", cwd: "/tmp", subagentType: "Reviewer" };
  const spec = buildSpec(input, readAgentToolLimits({}), settings, "medium", REVIEWER);
  expect(spec.launchMode).toBe("fork");
  expect(spec.disallowedTools).toEqual(["Write", "Edit"]);
});

test("runAgent resolves a definition through the registry dependency", async () => {
  const { launcher, calls } = makeLauncher();
  const context = makeContext("definition");
  const deps: AgentToolDeps = { launcher: () => launcher, definitions: fakeRegistry([REVIEWER]) };
  await runAgent({ prompt: PROMPT, subagent_type: "Reviewer" }, context, deps);
  expect(calls.spec?.role).toBe("Reviewer");
  expect(calls.spec?.modelCode).toBe("opus");
  expect(calls.spec?.disallowedTools).toEqual(["Write", "Edit"]);
  expect(calls.spec?.cacheTtl).toBe("1h");
});

test("runAgent marks a synchronous result that violates the output schema as an error", async () => {
  const { launcher } = makeLauncher(completion("no json at all", "completed"));
  const context = makeContext("schema-violation");
  const result = await runAgent({ prompt: PROMPT, run_in_background: false, output_schema: { required: ["result"] } }, context, depsOf(launcher));
  expect(result.isError).toBe(true);
  expect(result.text).toContain("did not contain JSON");
});

test("runAgent marks a result missing required keys as an error", async () => {
  const { launcher } = makeLauncher(completion("{\"other\":1}", "completed"));
  const context = makeContext("schema-missing");
  const result = await runAgent({ prompt: PROMPT, run_in_background: false, output_schema: { required: ["result"] } }, context, depsOf(launcher));
  expect(result.isError).toBe(true);
  expect(result.text).toContain("missing required keys");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
