// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy decyzji uruchomienia subagenta: przepuszczanie, odmowa, przerwanie, przepisanie pól.

import { expect, test } from "bun:test";
import { isHardAbort, resolveSpawn } from "../../src/agents/spawn.ts";
import type { SpawnHook, SpawnHookResult } from "../../src/agents/spawn.ts";
import type { AgentSpec } from "../../src/agents/types.ts";

function baseSpec(): AgentSpec {
  return {
    role: "executor",
    modelCode: "inherit",
    launchMode: "nested",
    isolation: "inherit",
    prompt: "p",
  };
}

function hook(result: SpawnHookResult): SpawnHook {
  return { apply: () => result };
}

test("resolveSpawn spawns with no rewrites when every hook passes", () => {
  const decision = resolveSpawn(baseSpec(), [hook({ pass: true }), hook({ pass: true })], false);
  expect(decision.type).toBe("spawn");
  if (decision.type === "spawn") expect(decision.rewritten).toEqual([]);
});

test("resolveSpawn denies with the hook reason when a hook denies", () => {
  const decision = resolveSpawn(baseSpec(), [hook({ deny: "policy" })], false);
  expect(decision.type).toBe("deny");
  if (decision.type === "deny") expect(decision.reason).toBe("policy");
});

test("resolveSpawn throws when a hook denies while the signal is already aborted", () => {
  expect(() => resolveSpawn(baseSpec(), [hook({ deny: "policy" })], true)).toThrow();
});

test("resolveSpawn merges a rewrite and records the changed field names", () => {
  const decision = resolveSpawn(baseSpec(), [hook({ rewrite: { modelCode: "o1" } })], false);
  expect(decision.type).toBe("spawn");
  if (decision.type === "spawn") {
    expect(decision.spec.modelCode).toBe("o1");
    expect(decision.rewritten).toContain("modelCode");
  }
});

test("resolveSpawn treats a hook that neither passes nor rewrites as a refusal", () => {
  const decision = resolveSpawn(baseSpec(), [hook({} as SpawnHookResult)], false);
  expect(decision.type).toBe("deny");
});

test("isHardAbort distinguishes a hard abort from a user interrupt", () => {
  expect(isHardAbort(true, "cancel")).toBe(true);
  expect(isHardAbort(true, "interrupt")).toBe(false);
  expect(isHardAbort(false, undefined)).toBe(false);
});
