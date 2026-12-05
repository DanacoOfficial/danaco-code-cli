// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cache/ttl-policy.test.ts
// Responsibility:   Testy polityki TTL: wybór TTL, źródła zapytań, TTL wiadomości, bety i rodziny modeli.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { resolveCacheKeys } from "@danaco-code-cli/engine/cache/keys.ts";
import { cachingDisabledForModel, matchesSource, resolveMessagesTtl, resolveTtl } from "@danaco-code-cli/engine/cache/ttl-policy.ts";

const keys = resolveCacheKeys({});
const base = { querySource: "repl_main_thread", subscriber: true, usingOverage: false };

test("ttl-policy: a subscriber on an allowlisted main-thread source receives the one hour ttl", () => {
  expect(resolveTtl(keys, base)).toEqual({ ttl: "1h", reason: "subscriber" });
});

test("ttl-policy: forcing five minutes wins over every other input", () => {
  expect(resolveTtl(resolveCacheKeys({ DANACO_CODE_CLI_CACHE_TTL_FORCE_5M: "1" }), base)).toEqual({ ttl: "5m", reason: "force_5m_env" });
});

test("ttl-policy: environment ttl is chosen per main thread or subagent before settings", () => {
  const configured = resolveCacheKeys({ DANACO_CODE_CLI_CACHE_TTL_MAIN: "5m", DANACO_CODE_CLI_CACHE_TTL_SUBAGENT: "1h" });
  expect(resolveTtl(configured, base)).toEqual({ ttl: "5m", reason: "env" });
  expect(resolveTtl(configured, { ...base, querySource: "agent_tool" })).toEqual({ ttl: "1h", reason: "env" });
  expect(resolveTtl(keys, { ...base, settingTtlMain: "5m" })).toEqual({ ttl: "5m", reason: "setting" });
});

test("ttl-policy: agent frontmatter applies unless it asks for one hour during overage", () => {
  expect(resolveTtl(keys, { ...base, agentFrontmatterTtl: "1h" })).toEqual({ ttl: "1h", reason: "agent_frontmatter" });
  expect(resolveTtl(keys, { ...base, agentFrontmatterTtl: "1h", usingOverage: true })).toEqual({ ttl: "5m", reason: "default" });
});

test("ttl-policy: enabling one hour globally, non subscribers, overage, foreign sources and live five minute models", () => {
  expect(resolveTtl(resolveCacheKeys({ DANACO_CODE_CLI_CACHE_ENABLE_1H: "true" }), { ...base, subscriber: false })).toEqual({ ttl: "1h", reason: "enable_1h_env" });
  expect(resolveTtl(keys, { ...base, subscriber: false })).toEqual({ ttl: "5m", reason: "default" });
  expect(resolveTtl(keys, { ...base, usingOverage: true })).toEqual({ ttl: "5m", reason: "default" });
  expect(resolveTtl(keys, { ...base, querySource: "agent_tool" })).toEqual({ ttl: "5m", reason: "default" });
  expect(resolveTtl(keys, { ...base, live5mModel: true })).toEqual({ ttl: "5m", reason: "live_5m_cache" });
  expect(resolveTtl(keys, { ...base, cachingDisabledForModel: true }).reason).toBe("caching_disabled");
});

test("ttl-policy: messages ttl follows the system ttl and the configuration can only shorten it to five minutes", () => {
  expect(resolveMessagesTtl(keys, "1h", true)).toBe("1h");
  expect(resolveMessagesTtl(keys, "5m", true)).toBe("5m");
  expect(resolveMessagesTtl(keys, "1h", false)).toBeUndefined();
  expect(resolveMessagesTtl(resolveCacheKeys({ DANACO_CODE_CLI_CACHE_TTL_MESSAGES: "5m" }), "1h", true)).toBe("5m");
  expect(resolveMessagesTtl(resolveCacheKeys({ DANACO_CODE_CLI_CACHE_TTL_MESSAGES: "1h" }), "5m", true)).toBe("5m");
});

test("ttl-policy: source matching with a wildcard prefix and an exact name", () => {
  expect(matchesSource("repl_main_thread_x", ["repl_main_thread*"])).toBe(true);
  expect(matchesSource("sdk2", ["sdk"])).toBe(false);
});

test("ttl-policy: model families listed as disabled turn caching off regardless of letter case", () => {
  const disabled = resolveCacheKeys({ DANACO_CODE_CLI_CACHE_DISABLED_MODEL_FAMILIES: "fable,mythos" });
  expect(cachingDisabledForModel("provider-fable-5-1", disabled)).toBe(true);
  expect(cachingDisabledForModel("Provider-MYTHOS-5-2", disabled)).toBe(true);
  expect(cachingDisabledForModel("provider-opus-4-8", disabled)).toBe(false);
  expect(cachingDisabledForModel("provider-fable-5-1", keys)).toBe(false);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
