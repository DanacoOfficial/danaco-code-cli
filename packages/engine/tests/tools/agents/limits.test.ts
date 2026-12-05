// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/agents/limits.test.ts
// Responsibility:   Testy limitów narzędzia Agent: odczyt grupy AGENT, egzekwowanie głębokości/współbieżności/sesji, bieżąca głębokość ze środowiska oraz rozwiązanie wysiłku lower/higher.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import {
  checkSpawnLimits,
  currentDepth,
  depthMessage,
  readAgentToolLimits,
  resolveEffort,
  spawnLimitsOf,
} from "@danaco-code-cli/engine/tools/agents/limits.ts";
import type { SpawnLimits } from "@danaco-code-cli/engine/agents/shared-types.ts";

test("default limits follow the contract fallbacks", () => {
  const limits = readAgentToolLimits({});
  expect(limits.MAX_SPAWN_DEPTH).toBe(1);
  expect(limits.MAX_CONCURRENT).toBe(5);
  expect(limits.MAX_PER_SESSION).toBe(0);
  expect(limits.SYNC_DEFAULT).toBe(false);
  expect(limits.FORK_ENABLE).toBe(true);
  expect(limits.REMOTE_ENABLE).toBe(false);
  expect(limits.HANDBACK_ENABLE).toBe(true);
});

test("environment overrides the limit values", () => {
  const limits = readAgentToolLimits({ DANACO_CODE_CLI_AGENT_MAX_SPAWN_DEPTH: "3", DANACO_CODE_CLI_AGENT_MODEL_FORCE: "opus" });
  expect(limits.MAX_SPAWN_DEPTH).toBe(3);
  expect(limits.MODEL_FORCE).toBe("opus");
  expect(spawnLimitsOf(limits)).toEqual({ maxDepth: 3, maxConcurrent: 5, maxPerSession: 0 });
});

test("depth, concurrency and per-session limits each stop the spawn", () => {
  const limits: SpawnLimits = { maxDepth: 1, maxConcurrent: 2, maxPerSession: 3 };
  expect(checkSpawnLimits(limits, { depth: 0, concurrent: 0, perSession: 0 })).toEqual({ allowed: true });
  const depth = checkSpawnLimits(limits, { depth: 1, concurrent: 0, perSession: 0 });
  expect(depth.allowed).toBe(false);
  if (!depth.allowed) expect(depth.limit).toBe("maxDepth");
  const concurrent = checkSpawnLimits(limits, { depth: 0, concurrent: 2, perSession: 0 });
  expect(concurrent.allowed).toBe(false);
  if (!concurrent.allowed) expect(concurrent.limit).toBe("maxConcurrent");
  const session = checkSpawnLimits(limits, { depth: 0, concurrent: 0, perSession: 3 });
  expect(session.allowed).toBe(false);
  if (!session.allowed) expect(session.limit).toBe("maxPerSession");
});

test("a zero limit is never enforced", () => {
  const limits: SpawnLimits = { maxDepth: 0, maxConcurrent: 0, maxPerSession: 0 };
  expect(checkSpawnLimits(limits, { depth: 9, concurrent: 9, perSession: 9 })).toEqual({ allowed: true });
});

test("depth message names the limit variable", () => {
  const message = depthMessage({ depth: 1, concurrent: 0, perSession: 0 }, { maxDepth: 1, maxConcurrent: 5, maxPerSession: 0 });
  expect(message).toContain("nesting limit reached (depth 1 of 1)");
  expect(message).toContain("DANACO_CODE_CLI_AGENT_MAX_SPAWN_DEPTH");
});

test("current depth is 1 for a background agent and 0 otherwise", () => {
  expect(currentDepth({ DANACO_SUBAGENT: "1" })).toBe(1);
  expect(currentDepth({})).toBe(0);
  expect(currentDepth({ DANACO_SUBAGENT: "0" })).toBe(0);
});

test("absolute effort passes through unchanged", () => {
  expect(resolveEffort("medium", "high", true)).toBe("high");
  expect(resolveEffort("high", "low", true)).toBe("low");
});

test("relative effort shifts one level and clamps at the bounds", () => {
  expect(resolveEffort("medium", "lower", true)).toBe("low");
  expect(resolveEffort("medium", "higher", true)).toBe("high");
  expect(resolveEffort("low", "lower", true)).toBe("low");
  expect(resolveEffort("max", "higher", true)).toBe("max");
});

test("relative effort disabled returns the parent effort", () => {
  expect(resolveEffort("high", "lower", false)).toBe("high");
  expect(resolveEffort("high", "higher", false)).toBe("high");
});

test("an unknown parent effort falls back to the medium baseline", () => {
  expect(resolveEffort("bogus" as never, "higher", true)).toBe("high");
  expect(resolveEffort("bogus" as never, "lower", true)).toBe("low");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
