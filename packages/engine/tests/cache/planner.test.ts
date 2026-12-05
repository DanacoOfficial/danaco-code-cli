// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cache/planner.test.ts
// Responsibility:   Testy planera żądania: TTL systemu i wiadomości, bety, znaczniki oraz symulacja proxy.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { resolveCacheKeys } from "@danaco-code-cli/engine/cache/keys.ts";
import { ONE_HOUR_BETA, planRequest } from "@danaco-code-cli/engine/cache/planner.ts";
import type { PlanRequestInput } from "@danaco-code-cli/engine/cache/planner.ts";

const keys = resolveCacheKeys({});
const input: PlanRequestInput = {
  systemParts: ["x-anthropic-billing-header: 1", "static", "__SYSTEM_PROMPT_DYNAMIC_BOUNDARY__", "dynamic"],
  entries: [
    { type: "user", message: { content: "hello" } },
    { type: "assistant", message: { id: "m1", content: [{ type: "text", text: "hi" }] } },
    { type: "user", message: { content: [{ type: "text", text: "again" }, { type: "text", text: "  " }] } },
  ],
  ttl: { querySource: "repl_main_thread", subscriber: true, usingOverage: false },
  system: { projectBlocks: new Set(), globalStrategy: true },
  placement: { cachingEnabled: true, skipCacheWrite: false, canMarkApiSystem: true, forkCachePin: false, requestLevelMarker: false, forkPinStepBack: false },
};

function markedMessages(plan: ReturnType<typeof planRequest>): number[] {
  return plan.messages.flatMap((message, index) => (JSON.stringify(message.content).includes("cache_control") ? [index] : []));
}

function markerCount(plan: ReturnType<typeof planRequest>): number {
  return JSON.stringify([plan.system, plan.messages]).split('"cache_control"').length - 1;
}

test("planner: a subscriber request gets one hour system and message markers and the one hour beta", () => {
  const plan = planRequest(input, keys);
  expect(plan.systemTtl).toEqual({ ttl: "1h", reason: "subscriber" });
  expect(plan.messagesTtl).toBe("1h");
  expect(plan.caching).toBe(true);
  expect(plan.requiredBetas).toEqual([ONE_HOUR_BETA]);
  expect(plan.system.map((b) => b.cache_control?.ttl)).toEqual([undefined, "1h", "1h"]);
  const last = plan.messages[2]!.content as Array<{ cache_control?: unknown }>;
  expect(last.length).toBe(1);
  expect(last[0]?.cache_control).toEqual({ type: "ephemeral", ttl: "1h" });
});

test("planner: a 5m request carries markers without the ttl field and no beta", () => {
  const plan = planRequest({ ...input, ttl: { ...input.ttl, subscriber: false } }, keys);
  expect(plan.systemTtl).toEqual({ ttl: "5m", reason: "default" });
  expect(plan.requiredBetas).toEqual([]);
  expect(plan.system.map((b) => b.cache_control)).toEqual([undefined, { type: "ephemeral", scope: "global" }, { type: "ephemeral" }]);
  expect((plan.messages[2]!.content as Array<{ cache_control?: unknown }>)[0]?.cache_control).toEqual({ type: "ephemeral" });
});

test("planner: with caching disabled nothing carries a marker and no beta is required", () => {
  const plan = planRequest({ ...input, placement: { ...input.placement, cachingEnabled: false } }, keys);
  expect(plan.system.every((b) => b.cache_control === undefined)).toBe(true);
  expect(markerCount(plan)).toBe(0);
  expect(plan.caching).toBe(false);
  expect(plan.requiredBetas).toEqual([]);
  expect(plan.messagesTtl).toBeUndefined();
});

test("planner: api_system entries go on the wire as system messages and a non-empty tail carries the end marker", () => {
  const plan = planRequest({ ...input, entries: [...input.entries, { type: "api_system", message: { content: "reminder" } }] }, keys);
  expect(plan.messages.map((message) => message.role as string)).toEqual(["user", "assistant", "user", "system"]);
  expect(markedMessages(plan)).toEqual([3]);
  const demoted = planRequest({ ...input, entries: [...input.entries, { type: "api_system", message: { content: "reminder" } }], placement: { ...input.placement, canMarkApiSystem: false } }, keys);
  expect(markedMessages(demoted)).toEqual([2]);
});

const forkInput: PlanRequestInput = {
  ...input,
  entries: [
    { type: "user", uuid: "u0", message: { content: "hello" } },
    { type: "assistant", uuid: "a1", message: { content: [{ type: "text", text: "hi" }] } },
    { type: "user", uuid: "u2", message: { content: "again" } },
  ],
  placement: { ...input.placement, forkCachePin: true, forkPointUuid: "a1" },
};

test("planner: a pinned fork point adds a second message marker within four markers", () => {
  const plan = planRequest(forkInput, keys);
  expect(markedMessages(plan)).toEqual([1, 2]);
  expect(markerCount(plan)).toBe(4);
});

test("planner: a lower breakpoint limit drops the pin and then trailing system markers", () => {
  const three = planRequest(forkInput, resolveCacheKeys({ DANACO_CODE_CLI_CACHE_MAX_BREAKPOINTS: "3" }));
  expect(markedMessages(three)).toEqual([2]);
  expect(markerCount(three)).toBe(3);
  const two = planRequest(forkInput, resolveCacheKeys({ DANACO_CODE_CLI_CACHE_MAX_BREAKPOINTS: "2" }));
  expect(two.system.map((block) => block.cache_control?.scope)).toEqual([undefined, "global", undefined]);
  expect(markerCount(two)).toBe(2);
});

test("planner: a request level marker counts towards the limit and a custom marker selection replaces the prototype rule", () => {
  const requestLevel = planRequest({ ...forkInput, placement: { ...forkInput.placement, requestLevelMarker: true } }, keys);
  expect(markedMessages(requestLevel)).toEqual([2]);
  expect(markerCount(requestLevel)).toBe(3);
  const custom = planRequest({ ...input, selectMarkers: () => ({ markerIndices: new Set([0]), lastMarkerIndex: 0, forkPointPinned: false, parentPromptEndMarked: false }) }, keys);
  expect(custom.messages.map((message) => JSON.stringify(message.content).includes("cache_control"))).toEqual([true, false, false]);
});

test("planner: simulating a proxy strips every marker and every beta even for a subscriber", () => {
  const plan = planRequest(input, resolveCacheKeys({ DANACO_CODE_CLI_CACHE_SIMULATE_PROXY: "1" }));
  expect(markerCount(plan)).toBe(0);
  expect(plan.requiredBetas).toEqual([]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
