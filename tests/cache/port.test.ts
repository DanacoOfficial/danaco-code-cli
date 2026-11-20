// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy portu cache: plan z realnym kontekstem, degradacja znaczników, fakty rozmieszczenia oraz
// poszerzone opcje haka żądania.

import { expect, test } from "bun:test";
import { resolveCacheKeys } from "../../src/cache/keys.ts";
import { createCachePort, placementFactsOf } from "../../src/cache/port.ts";
import { applyRequestPlan } from "../../src/cache/request-hook.ts";
import type { PlannedRequest } from "../../src/cache/planner.ts";
import type { PipelineContext, PlacementFacts } from "../../src/engine/pipeline-ports.ts";
import type { MessageCreateParams, TextBlockParam } from "../../src/sdk/types.ts";

const ONE_HOUR_BETA = "extended-cache-ttl-2025-04-11";

function request(): MessageCreateParams {
  return {
    model: "o1",
    max_tokens: 100,
    system: "You are a coding agent.",
    tools: [
      { name: "Read", input_schema: { type: "object" } },
      { name: "Write", input_schema: { type: "object" } },
    ],
    messages: [
      { role: "user", content: "first" },
      { role: "assistant", content: "second" },
      { role: "user", content: "third" },
    ],
  };
}

function context(over: Partial<PipelineContext>): PipelineContext {
  return { querySource: "sdk", subscriber: false, usingOverage: false, ...over } as unknown as PipelineContext;
}

function plan(markers: number[], lastMarkerIndex: number, apiSystemIndices: number[]): PlannedRequest {
  return {
    placement: { markerIndices: new Set(markers), lastMarkerIndex, forkPointPinned: false, parentPromptEndMarked: false },
    apiSystemIndices,
  } as unknown as PlannedRequest;
}

test("port: prepare drives the real ttl chain from subscriber and query source", () => {
  const port = createCachePort(resolveCacheKeys({}));
  const subscriber = port.prepare(request(), context({ querySource: "sdk", subscriber: true }));
  expect(subscriber.plan.systemTtl).toEqual({ ttl: "1h", reason: "subscriber" });
  expect(subscriber.params.betas).toContain(ONE_HOUR_BETA);
  const free = port.prepare(request(), context({ subscriber: false }));
  expect(free.plan.systemTtl.ttl).toBe("5m");
  expect(free.params.betas ?? []).not.toContain(ONE_HOUR_BETA);
});

test("port: overage keeps a subscriber on five minutes", () => {
  const port = createCachePort(resolveCacheKeys({}));
  const result = port.prepare(request(), context({ subscriber: true, usingOverage: true }));
  expect(result.plan.systemTtl.ttl).toBe("5m");
});

test("port: a disabled model family turns caching off in prepare", () => {
  const port = createCachePort(resolveCacheKeys({ DANACO_CACHE_DISABLED_MODEL_FAMILIES: "o1" }));
  const result = port.prepare(request(), context({ subscriber: true }));
  expect(result.plan.systemTtl.reason).toBe("caching_disabled");
  const serialized = JSON.stringify({ system: result.params.system, tools: result.params.tools, messages: result.params.messages });
  expect(serialized).not.toContain("cache_control");
});

test("port: onWireError runs the end-mark retry once then spends the machine", () => {
  const port = createCachePort(resolveCacheKeys({}));
  const facts: PlacementFacts = { systemMarkedBeforeLast: true, apiSystemTailMarked: false, hasSecondMarker: true };
  expect(port.onWireError(400, "cache_control not permitted", facts)).toBe("retry:prompt-end-mark");
  expect(port.onWireError(400, "cache_control not permitted", facts)).toBeUndefined();
});

test("port: onRetrySucceeded closes the end-mark retry so later errors no longer retry", () => {
  const port = createCachePort(resolveCacheKeys({}));
  const facts: PlacementFacts = { systemMarkedBeforeLast: true, apiSystemTailMarked: false, hasSecondMarker: true };
  expect(port.onWireError(400, "cache_control not permitted", facts)).toBe("retry:prompt-end-mark");
  port.onRetrySucceeded();
  expect(port.onWireError(400, "cache_control not permitted", facts)).toBeUndefined();
});

test("port: a proxy rejecting the api_system tail marker demotes it once", () => {
  const port = createCachePort(resolveCacheKeys({}));
  const facts: PlacementFacts = { systemMarkedBeforeLast: false, apiSystemTailMarked: true, hasSecondMarker: false };
  expect(port.onWireError(400, "cache_control on system is not supported", facts)).toBe("retry:api-system-cache-demote");
  expect(port.onWireError(400, "cache_control on system is not supported", facts)).toBeUndefined();
});

test("port: non-marker wire errors are ignored by the degradation machine", () => {
  const port = createCachePort(resolveCacheKeys({}));
  const facts: PlacementFacts = { systemMarkedBeforeLast: true, apiSystemTailMarked: true, hasSecondMarker: false };
  expect(port.onWireError(413, "prompt is too long: 250000 tokens", facts)).toBeUndefined();
  expect(port.onWireError(400, "Unexpected role \"system\". The input message role must be user or assistant", facts)).toBeUndefined();
  expect(port.onWireError(500, "cache_control exploded", facts)).toBeUndefined();
  expect(port.onWireError(400, "rate limit reached", facts)).toBeUndefined();
});

test("port: placementFactsOf reads markers and api_system indices from the plan", () => {
  expect(placementFactsOf(plan([3], 3, []))).toEqual({ systemMarkedBeforeLast: false, apiSystemTailMarked: false, hasSecondMarker: false });
  expect(placementFactsOf(plan([1, 3], 3, [1]))).toEqual({ systemMarkedBeforeLast: true, apiSystemTailMarked: false, hasSecondMarker: true });
  expect(placementFactsOf(plan([1, 3], 3, [3]))).toEqual({ systemMarkedBeforeLast: false, apiSystemTailMarked: true, hasSecondMarker: true });
});

test("port: usage helpers are exposed for the pipeline", () => {
  const port = createCachePort(resolveCacheKeys({}));
  const normalized = port.normalizeUsage({
    input_tokens: 10,
    output_tokens: 4,
    cache_creation_input_tokens: 6,
    cache_read_input_tokens: 2,
    cache_creation: { ephemeral_5m_input_tokens: 4, ephemeral_1h_input_tokens: 2 },
  });
  expect(normalized).toMatchObject({ inputTokens: 10, cacheCreation5m: 4, cacheCreation1h: 2 });
  const merged = port.mergeUsageFrame(
    { input_tokens: 5, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    { input_tokens: 9 },
  );
  expect(merged.input_tokens).toBe(9);
});

test("request-hook: empty options stay byte-identical to the previous defaults", () => {
  const keys = resolveCacheKeys({});
  const a = JSON.stringify(applyRequestPlan(request(), keys).params);
  const b = JSON.stringify(applyRequestPlan(request(), keys, {}).params);
  expect(b).toBe(a);
});

test("request-hook: ttl options thread the subscriber decision into the plan", () => {
  const keys = resolveCacheKeys({});
  const sub = applyRequestPlan(request(), keys, { querySource: "sdk", ttl: { subscriber: true } });
  expect(sub.plan.systemTtl.ttl).toBe("1h");
  expect(sub.params.betas).toContain(ONE_HOUR_BETA);
});

test("request-hook: system options scope static blocks when global strategy is on", () => {
  const keys = resolveCacheKeys({});
  const params: MessageCreateParams = {
    model: "o1",
    max_tokens: 100,
    system: [
      { type: "text", text: "static base prompt" },
      { type: "text", text: "__SYSTEM_PROMPT_DYNAMIC_BOUNDARY__" },
      { type: "text", text: "dynamic tail" },
    ],
    messages: [{ role: "user", content: "hi" }],
  };
  const scoped = applyRequestPlan(params, keys, { system: { globalStrategy: true } });
  const scopes = (scoped.params.system as TextBlockParam[]).map((block) => block.cache_control?.scope);
  expect(scopes).toContain("global");
  const plain = applyRequestPlan(params, keys);
  const plainScopes = (plain.params.system as TextBlockParam[]).map((block) => block.cache_control);
  expect(plainScopes.every((control) => control === undefined)).toBe(true);
});
