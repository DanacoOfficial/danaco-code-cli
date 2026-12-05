// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/agents/spawn.test.ts
// Responsibility:   Testy decyzji uruchomienia subagenta: przepuszczanie, odmowa, przerwanie, przepisanie pól.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { isHardAbort, resolveSpawn } from "@danaco-code-cli/engine/agents/spawn.ts";
import type { SpawnHook, SpawnHookResult } from "@danaco-code-cli/engine/agents/spawn.ts";
import type { AgentSpec } from "@danaco-code-cli/engine/agents/types.ts";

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
  if (decision.type !== "spawn") throw new Error("expected a spawn");
  expect(decision.rewritten).toEqual([]);
});

test("resolveSpawn denies with the hook reason when a hook denies", () => {
  const decision = resolveSpawn(baseSpec(), [hook({ deny: "policy" })], false);
  if (decision.type !== "deny") throw new Error("expected a denial");
  expect(decision.reason).toBe("policy");
});

test("resolveSpawn throws when a hook denies while the signal is already aborted", () => {
  expect(() => resolveSpawn(baseSpec(), [hook({ deny: "policy" })], true)).toThrow();
});

test("resolveSpawn merges a rewrite and records the changed field names", () => {
  const decision = resolveSpawn(baseSpec(), [hook({ rewrite: { modelCode: "o1" } })], false);
  if (decision.type !== "spawn") throw new Error("expected a spawn");
  expect(decision.spec.modelCode).toBe("o1");
  expect(decision.rewritten).toContain("modelCode");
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
