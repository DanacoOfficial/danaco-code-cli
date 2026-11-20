// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy planera żądania: TTL systemu i wiadomości, bety, znaczniki oraz symulacja proxy.

import { expect, test } from "bun:test";
import { resolveCacheKeys } from "../../src/cache/keys.ts";
import { ONE_HOUR_BETA, planRequest } from "../../src/cache/planner.ts";
import type { PlanRequestInput } from "../../src/cache/planner.ts";

const keys = resolveCacheKeys({});
const input: PlanRequestInput = {
  systemParts: ["x-anthropic-billing-header: 1", "static", "__SYSTEM_PROMPT_DYNAMIC_BOUNDARY__", "dynamic"],
  tools: [{ name: "Read", input_schema: {} }, { name: "Lazy", input_schema: {}, defer_loading: true }],
  entries: [
    { type: "user", message: { content: "hello" } },
    { type: "assistant", message: { id: "m1", content: [{ type: "text", text: "hi" }] } },
    { type: "user", message: { content: [{ type: "text", text: "again" }, { type: "text", text: "  " }] } },
  ],
  ttl: { querySource: "repl_main_thread", subscriber: true, usingOverage: false },
  system: { projectBlocks: new Set(), globalStrategy: true },
  placement: { cachingEnabled: true, skipCacheWrite: false, canMarkApiSystem: true, forkCachePin: false, requestLevelMarker: false, forkPinStepBack: false },
  tailTerms: { proxyDemoted: false, experimentalBetasDisabled: false, simulateProxyUsage: false, skipMessageCacheMarkers: false },
  estimate: (text) => text.length,
};

test("planner: a subscriber request gets one hour system markers, five minute message markers and the one hour beta", () => {
  const plan = planRequest(input, keys);
  expect(plan.systemTtl).toEqual({ ttl: "1h", reason: "subscriber" });
  expect(plan.messagesTtl).toBe("5m");
  expect(plan.requiredBetas).toEqual([ONE_HOUR_BETA]);
  expect(plan.system.map((b) => b.cache_control?.ttl)).toEqual([undefined, "1h", "1h"]);
  expect(plan.tools[0]?.cache_control?.ttl).toBe("1h");
  const last = plan.messages[2]!.content as Array<{ cache_control?: unknown }>;
  expect(last.length).toBe(1);
  expect(last[0]?.cache_control).toEqual({ type: "ephemeral", ttl: "5m" });
  expect(plan.tail.messagesAfterMarker).toBe(0);
});

test("planner: with caching disabled nothing carries a marker and no beta is required", () => {
  const plan = planRequest({ ...input, placement: { ...input.placement, cachingEnabled: false } }, keys);
  expect(plan.system.every((b) => b.cache_control === undefined)).toBe(true);
  expect(plan.tools.every((t) => t.cache_control === undefined)).toBe(true);
  expect(plan.requiredBetas).toEqual([]);
  expect(plan.messagesTtl).toBeUndefined();
  expect(plan.tail.reason).toBe("caching_off");
});

test("planner: api_system entries are reported by index and not converted into messages", () => {
  const plan = planRequest({ ...input, entries: [...input.entries, { type: "api_system", message: { content: "reminder" } }] }, keys);
  expect(plan.apiSystemIndices).toEqual([3]);
  expect(plan.messages.length).toBe(3);
  expect(plan.placement.lastMarkerIndex).toBe(3);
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

function markerCount(plan: ReturnType<typeof planRequest>): number {
  return JSON.stringify([plan.system, plan.tools, plan.messages]).split('"cache_control"').length - 1;
}

test("planner: a pinned fork point takes the tool marker slot so the request stays within four markers", () => {
  const plan = planRequest(forkInput, keys);
  expect([...plan.placement.markerIndices].sort()).toEqual([1, 2]);
  expect(plan.tools.every((tool) => tool.cache_control === undefined)).toBe(true);
  expect(markerCount(plan)).toBe(4);
});

test("planner: a lower breakpoint limit drops the tool marker, then the pin and then trailing system markers", () => {
  const three = planRequest(forkInput, resolveCacheKeys({ DANACO_CACHE_MAX_BREAKPOINTS: "3" }));
  expect([...three.placement.markerIndices]).toEqual([2]);
  expect(three.placement.forkPointPinned).toBe(false);
  expect(markerCount(three)).toBe(3);
  const two = planRequest(forkInput, resolveCacheKeys({ DANACO_CACHE_MAX_BREAKPOINTS: "2" }));
  expect(two.system.map((block) => block.cache_control?.scope)).toEqual([undefined, "global", undefined]);
  expect(markerCount(two)).toBe(2);
});

test("planner: a request level marker counts towards the limit and a custom marker selection replaces the prototype rule", () => {
  const requestLevel = planRequest({ ...forkInput, placement: { ...forkInput.placement, requestLevelMarker: true } }, keys);
  expect([...requestLevel.placement.markerIndices]).toEqual([2]);
  expect(markerCount(requestLevel)).toBe(3);
  const custom = planRequest({ ...input, selectMarkers: () => ({ markerIndices: new Set([0]), lastMarkerIndex: 0, forkPointPinned: false, parentPromptEndMarked: false }) }, keys);
  expect(custom.messages.map((message) => JSON.stringify(message.content).includes("cache_control"))).toEqual([true, false, false]);
});

test("planner: simulating a proxy strips every marker and every beta even for a subscriber", () => {
  const plan = planRequest(input, resolveCacheKeys({ DANACO_CACHE_SIMULATE_PROXY: "1" }));
  expect(plan.system.every((b) => b.cache_control === undefined)).toBe(true);
  expect(plan.tools.every((t) => t.cache_control === undefined)).toBe(true);
  expect(plan.requiredBetas).toEqual([]);
});
