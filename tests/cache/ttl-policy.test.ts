// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy polityki TTL: wybór TTL, źródła zapytań, TTL wiadomości, bety i rodziny modeli.

import { expect, test } from "bun:test";
import { resolveCacheKeys } from "../../src/cache/keys.ts";
import { cachingDisabledForModel, matchesSource, requiresOneHourBeta, resolveMessagesTtl, resolveTtl, transcriptMarkerTtl } from "../../src/cache/ttl-policy.ts";

const keys = resolveCacheKeys({});
const base = { querySource: "repl_main_thread", subscriber: true, usingOverage: false };

test("ttl-policy: a subscriber on an allowlisted main-thread source receives the one hour ttl", () => {
  expect(resolveTtl(keys, base)).toEqual({ ttl: "1h", reason: "subscriber" });
});

test("ttl-policy: forcing five minutes wins over every other input", () => {
  expect(resolveTtl(resolveCacheKeys({ DANACO_CACHE_TTL_FORCE_5M: "1" }), base)).toEqual({ ttl: "5m", reason: "force_5m_env" });
});

test("ttl-policy: environment ttl is chosen per main thread or subagent before settings", () => {
  const configured = resolveCacheKeys({ DANACO_CACHE_TTL_MAIN: "5m", DANACO_CACHE_TTL_SUBAGENT: "1h" });
  expect(resolveTtl(configured, base)).toEqual({ ttl: "5m", reason: "env" });
  expect(resolveTtl(configured, { ...base, querySource: "agent_tool" })).toEqual({ ttl: "1h", reason: "env" });
  expect(resolveTtl(keys, { ...base, settingTtlMain: "5m" })).toEqual({ ttl: "5m", reason: "setting" });
});

test("ttl-policy: agent frontmatter applies unless it asks for one hour during overage", () => {
  expect(resolveTtl(keys, { ...base, agentFrontmatterTtl: "1h" })).toEqual({ ttl: "1h", reason: "agent_frontmatter" });
  expect(resolveTtl(keys, { ...base, agentFrontmatterTtl: "1h", usingOverage: true })).toEqual({ ttl: "5m", reason: "default" });
});

test("ttl-policy: enabling one hour globally, non subscribers, overage, foreign sources and live five minute models", () => {
  expect(resolveTtl(resolveCacheKeys({ DANACO_CACHE_ENABLE_1H: "true" }), { ...base, subscriber: false })).toEqual({ ttl: "1h", reason: "enable_1h_env" });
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
  expect(resolveMessagesTtl(resolveCacheKeys({ DANACO_CACHE_TTL_MESSAGES: "5m" }), "1h", true)).toBe("5m");
  expect(resolveMessagesTtl(resolveCacheKeys({ DANACO_CACHE_TTL_MESSAGES: "1h" }), "5m", true)).toBe("5m");
});

test("ttl-policy: transcript marker ttl, source matching with wildcard and the one hour beta requirement", () => {
  expect(transcriptMarkerTtl("1h", "5m")).toBe("5m");
  expect(transcriptMarkerTtl("1h", undefined)).toBe("1h");
  expect(transcriptMarkerTtl("5m", undefined)).toBeUndefined();
  expect(matchesSource("repl_main_thread_x", ["repl_main_thread*"])).toBe(true);
  expect(matchesSource("sdk2", ["sdk"])).toBe(false);
  expect(requiresOneHourBeta("1h")).toBe(true);
  expect(requiresOneHourBeta("5m")).toBe(false);
});

test("ttl-policy: model families listed as disabled turn caching off regardless of letter case", () => {
  const disabled = resolveCacheKeys({ DANACO_CACHE_DISABLED_MODEL_FAMILIES: "fable,mythos" });
  expect(cachingDisabledForModel("provider-fable-5-1", disabled)).toBe(true);
  expect(cachingDisabledForModel("Provider-MYTHOS-5-2", disabled)).toBe(true);
  expect(cachingDisabledForModel("provider-opus-4-8", disabled)).toBe(false);
  expect(cachingDisabledForModel("provider-fable-5-1", keys)).toBe(false);
});
