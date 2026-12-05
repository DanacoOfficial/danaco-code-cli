// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cache/keys.test.ts
// Responsibility:   Testy kluczy sektora cache: wartości domyślne i nadpisania.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { findEntry, groupNames } from "@danaco-code-cli/config/index.ts";
import { CACHE_POLICY, resolveCacheKeys } from "@danaco-code-cli/engine/cache/keys.ts";

test("keys: defaults when environment is empty", () => {
  const keys = resolveCacheKeys({});
  expect(keys.maxBreakpoints).toBe(4);
  expect(keys.ttlShort).toBe("5m");
  expect(keys.ttlLong).toBe("1h");
  expect(keys.readMultiplier).toBe(0.1);
  expect(keys.write5mMultiplier).toBe(1.25);
  expect(keys.write1hMultiplier).toBe(2);
  expect(keys.policy).toBe("balanced");
  expect(keys.segments).toEqual(["T0", "T1", "T2"]);
  expect(keys.stability).toEqual({ T0: 0.95, T1: 0.8, T2: 0.4 });
  expect(keys.hash).toBe("sha256");
});

test("keys: CACHE group variables override defaults", () => {
  const keys = resolveCacheKeys({ DANACO_CODE_CLI_CACHE_MAX_BREAKPOINTS: "2", DANACO_CODE_CLI_CACHE_POLICY: "economical", DANACO_CODE_CLI_CACHE_HASH: "blake2b256" });
  expect(keys.maxBreakpoints).toBe(2);
  expect(keys.policy).toBe("economical");
  expect(keys.hash).toBe("blake2b256");
});

test("keys: invalid enum values fall back to defaults", () => {
  const keys = resolveCacheKeys({ DANACO_CODE_CLI_CACHE_TTL_LONG: "2h", DANACO_CODE_CLI_CACHE_POLICY: "turbo", DANACO_CODE_CLI_CACHE_HASH: "md5" });
  expect(keys.ttlLong).toBe("1h");
  expect(keys.policy).toBe("balanced");
  expect(keys.hash).toBe("sha256");
});

test("keys: request pipeline ttl inputs are parsed and every variable has a registry entry", () => {
  expect(resolveCacheKeys({})).toMatchObject({ agentTtl: undefined, querySource: undefined, subagentEvict: false, ttlMessages: undefined, forkPin: false });
  expect(resolveCacheKeys({ DANACO_CODE_CLI_CACHE_FORK_PIN: "1" }).forkPin).toBe(true);
  const keys = resolveCacheKeys({ DANACO_CODE_CLI_CACHE_AGENT_TTL: "1h", DANACO_CODE_CLI_CACHE_QUERY_SOURCE: "sdk", DANACO_CODE_CLI_CACHE_SUBAGENT_EVICT: "1", DANACO_CODE_CLI_CACHE_TTL_MESSAGES: "1h" });
  expect(keys).toMatchObject({ agentTtl: "1h", querySource: "sdk", subagentEvict: true, ttlMessages: undefined });
  expect(resolveCacheKeys({ DANACO_CODE_CLI_CACHE_TTL_MESSAGES: "5m" }).ttlMessages).toBe("5m");
  for (const name of ["AGENT_TTL", "QUERY_SOURCE", "SUBAGENT_EVICT", "FORK_PIN", "TTL_MESSAGES", "TTL_MAIN", "TTL_SUBAGENT", "TTL_FORCE_5M", "ENABLE_1H", "ONE_HOUR_SOURCES", "DISABLED_MODEL_FAMILIES"])
    expect(findEntry("DANACO_CODE_CLI_CACHE_" + name)?.tab).toBe("Code CLI / Cache promptów");
  expect(findEntry("DANACO_CODE_CLI_CACHE_TTL_MESSAGES")?.allowed).toEqual(["5m"]);
});

test("keys: group exposes head variable and short member names", () => {
  const names = groupNames(CACHE_POLICY);
  expect(names[0]).toBe("DANACO_CODE_CLI_CACHE");
  expect(names).toContain("DANACO_CODE_CLI_CACHE_READ_MULTIPLIER");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
