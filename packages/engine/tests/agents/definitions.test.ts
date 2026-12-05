// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/agents/definitions.test.ts
// Responsibility:   Testy rejestru definicji: normalizacja i niejednoznaczność typu, scalanie wbudowanych, budowa specyfikacji z definicji, bramka spawnu oraz odczyt ustawień modułu.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildRegistry,
  createDefinitionRegistry,
  createSpawnGate,
  loadDefinitionRegistry,
  normalizeAgentType,
  readAgentDefinitionsConfig,
  specFromDefinition,
} from "@danaco-code-cli/engine/agents/definitions.ts";
import { resolveDefinitionModel } from "@danaco-code-cli/engine/agents/builtins-wiring.ts";
import type { AgentDefinition } from "@danaco-code-cli/engine/agents/shared-types.ts";
import type { AgentSpec } from "@danaco-code-cli/engine/agents/types.ts";
import type { SpawnHook } from "@danaco-code-cli/engine/agents/spawn.ts";

function definition(name: string, extra: Partial<AgentDefinition> = {}): AgentDefinition {
  return { name, description: `${name} agent`, source: "project", prompt: `do ${name}`, ...extra };
}

function sampleSpec(): AgentSpec {
  return { role: "executor", modelCode: "s1", launchMode: "nested", isolation: "inherit", prompt: "task" };
}

test("normalizeAgentType strips case, whitespace, dashes and underscores", () => {
  expect(normalizeAgentType("Ex-plore_ Agent")).toBe("exploreagent");
  expect(normalizeAgentType("code-review")).toBe("codereview");
});

test("resolve finds an exact name before any normalization", () => {
  const registry = createDefinitionRegistry([definition("Explore"), definition("explore-helper")], true);
  expect(registry.resolve("Explore")?.name).toBe("Explore");
  expect(registry.list().length).toBe(2);
});

test("resolve matches a single normalized candidate", () => {
  const registry = createDefinitionRegistry([definition("Code-Review")], true);
  const outcome = registry.resolveDetailed("code review");
  expect(outcome.kind).toBe("found");
  expect(registry.resolve("code_review")?.name).toBe("Code-Review");
});

test("resolveDetailed reports ambiguity when several names normalize alike", () => {
  const registry = createDefinitionRegistry([definition("a-b"), definition("a_b")], true);
  const outcome = registry.resolveDetailed("ab");
  expect(outcome.kind).toBe("ambiguous");
  if (outcome.kind === "ambiguous") expect(outcome.matches.sort()).toEqual(["a-b", "a_b"]);
  expect(registry.resolve("ab")).toBeUndefined();
});

test("resolveDetailed reports not_found with the available names", () => {
  const registry = createDefinitionRegistry([definition("Explore")], true);
  const outcome = registry.resolveDetailed("missing");
  expect(outcome.kind).toBe("not_found");
  if (outcome.kind === "not_found") expect(outcome.available).toEqual(["Explore"]);
});

test("the earlier definition wins on a duplicate name", () => {
  const registry = createDefinitionRegistry([definition("dup", { model: "first" }), definition("dup", { model: "second" })], true);
  expect(registry.resolve("dup")?.model).toBe("first");
  expect(registry.list().length).toBe(1);
});

test("buildRegistry merges the built-ins and honours the disable switch", () => {
  const enabled = buildRegistry([], {});
  expect(enabled.resolve("Explore")?.source).toBe("built-in");
  expect(enabled.resolve("Plan")?.permissionMode).toBe("plan");
  expect(enabled.builtinsEnabled()).toBe(true);
  const disabled = buildRegistry([], { DANACO_CODE_CLI_AGENT_BUILTINS_DISABLE: "true" });
  expect(disabled.resolve("Explore")).toBeUndefined();
  expect(disabled.builtinsEnabled()).toBe(false);
});

test("a loaded definition can shadow a built-in of the same name", () => {
  const registry = buildRegistry([definition("Explore", { model: "custom" })], {});
  expect(registry.resolve("Explore")?.model).toBe("custom");
});

test("specFromDefinition carries definition metadata onto the spec", () => {
  const def = definition("Explore", {
    model: "inherit",
    modelInheritCap: "opus",
    tools: ["read"],
    disallowedTools: ["write"],
    effort: "high",
    cacheTtl: "5m",
    omitDanacoMd: true,
  });
  const spec = specFromDefinition(def, "find auth", { launchMode: "nested", isolation: "inherit", parentId: "p1" });
  expect(spec.role).toBe("Explore");
  expect(spec.modelCode).toBe("inherit");
  expect(spec.modelInheritCap).toBe("opus");
  expect(spec.cacheTtl).toBe("5m");
  expect(spec.disallowedTools).toEqual(["write"]);
  expect(spec.whenToUse).toBe("Explore agent");
  expect(spec.prompt).toBe("find auth");
  expect(spec.parentId).toBe("p1");
});

test("specFromDefinition defaults the model to inherit and omits absent fields", () => {
  const spec = specFromDefinition(definition("plain"), "task", { launchMode: "nested", isolation: "inherit" });
  expect(spec.modelCode).toBe("inherit");
  expect(spec.tools).toBeUndefined();
  expect(spec.parentId).toBeUndefined();
});

test("the spawn gate passes a spec when every hook passes", () => {
  const hooks: SpawnHook[] = [{ apply: () => ({ pass: true }) }];
  const gate = createSpawnGate(hooks, () => false);
  const decision = gate.evaluate(sampleSpec());
  expect(decision.type).toBe("spawn");
});

test("the spawn gate denies a spec when a hook denies it", () => {
  const hooks: SpawnHook[] = [{ apply: () => ({ deny: "policy" }) }];
  const gate = createSpawnGate(hooks, () => false);
  const decision = gate.evaluate(sampleSpec());
  expect(decision.type).toBe("deny");
  if (decision.type === "deny") expect(decision.reason).toBe("policy");
});

test("the spawn gate records a hook rewrite without raising privileges", () => {
  const hooks: SpawnHook[] = [{ apply: () => ({ rewrite: { modelCode: "s2" } }) }];
  const gate = createSpawnGate(hooks, () => false);
  const decision = gate.evaluate(sampleSpec());
  expect(decision.type).toBe("spawn");
  if (decision.type === "spawn") {
    expect(decision.spec.modelCode).toBe("s2");
    expect(decision.rewritten).toContain("modelCode");
  }
});

test("resolveDefinitionModel keeps an explicit model and caps an inherited one", () => {
  const explicit = { name: "x", description: "", source: "project", prompt: "", model: "o1" } as const;
  expect(resolveDefinitionModel(explicit, "s1", false)).toBe("o1");
  const inherit = { name: "y", description: "", source: "built-in", prompt: "", modelInheritCap: "opus" } as const;
  expect(resolveDefinitionModel(inherit, "o-super", true)).toBe("opus");
  expect(resolveDefinitionModel(inherit, "s1", false)).toBe("s1");
});

test("readAgentDefinitionsConfig applies defaults and parses overrides", () => {
  const defaults = readAgentDefinitionsConfig({});
  expect(defaults.definitionDirs).toEqual([".danaco/agents"]);
  expect(defaults.builtinsEnabled).toBe(true);
  expect(defaults.observers.enabled).toBe(false);
  expect(defaults.progress.historyMax).toBe(50);
  const custom = readAgentDefinitionsConfig({
    DANACO_CODE_CLI_AGENT_DEFINITIONS_DIRS: "a, b",
    DANACO_CODE_CLI_AGENT_MEMORY_DIR: "/mem",
    DANACO_CODE_CLI_AGENT_OBSERVERS_ENABLE: "yes",
    DANACO_CODE_CLI_AGENT_OBSERVER_TYPE: "Plan",
    DANACO_CODE_CLI_AGENT_OBSERVER_EVERY_TURNS: "3",
    DANACO_CODE_CLI_AGENT_PROGRESS_SUMMARIES: "on",
    DANACO_CODE_CLI_AGENT_PROGRESS_HISTORY_MAX: "10",
  });
  expect(custom.definitionDirs).toEqual(["a", "b"]);
  expect(custom.memoryDir).toBe("/mem");
  expect(custom.observers).toEqual({ enabled: true, agentType: "Plan", everyNTurns: 3 });
  expect(custom.progress).toEqual({ enabled: true, historyMax: 10 });
});

test("loadDefinitionRegistry reads file definitions and merges built-ins", () => {
  const dir = mkdtempSync(join(tmpdir(), "danaco-defs-"));
  try {
    writeFileSync(join(dir, "reviewer.md"), "---\nname: Reviewer\ndescription: Reviews code\nmodel: opus\n---\nYou are the Reviewer.\n");
    const registry = loadDefinitionRegistry({ DANACO_CODE_CLI_AGENT_DEFINITIONS_DIRS: dir });
    expect(registry.resolve("Reviewer")?.model).toBe("opus");
    expect(registry.resolve("Explore")?.name).toBe("Explore");
    expect(registry.builtinsEnabled()).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("loadDefinitionRegistry drops built-ins when they are disabled", () => {
  const dir = mkdtempSync(join(tmpdir(), "danaco-defs-"));
  try {
    const registry = loadDefinitionRegistry({ DANACO_CODE_CLI_AGENT_DEFINITIONS_DIRS: dir, DANACO_CODE_CLI_AGENT_BUILTINS_DISABLE: "true" });
    expect(registry.resolve("Explore")).toBeUndefined();
    expect(registry.builtinsEnabled()).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
