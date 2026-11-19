// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy nakładania planu cache na parametry żądania bez mutacji wejścia.

import { expect, test } from "bun:test";
import { applyCachePlan, stripCacheControl } from "../../src/cache/wire-hook.ts";
import type { CachePlan } from "../../src/cache/allocator.ts";
import type { MessageCreateParams } from "../../src/sdk/types.ts";

const params: MessageCreateParams = {
  model: "o1",
  max_tokens: 100,
  system: [{ type: "text", text: "sys-a" }, { type: "text", text: "sys-b", cache_control: { type: "ephemeral" } }],
  messages: [
    { role: "user", content: [{ type: "text", text: "u1" }] },
    { role: "assistant", content: [{ type: "text", text: "a1" }, { type: "thinking", thinking: "t", signature: "s" }] },
  ],
};

const plan: CachePlan = {
  breakpoints: [{ index: 0, blockId: "system", ttl: "1h" }, { index: 1, blockId: "u1", ttl: "5m" }],
  prefixHash: "p",
  totalTokens: 0,
  expectedGain: 0,
  reasons: [],
};

test("wire-hook: strips existing cache_control everywhere", () => {
  const stripped = stripCacheControl(params);
  expect(Array.isArray(stripped.system) && stripped.system.every((b) => !("cache_control" in b))).toBe(true);
});

test("wire-hook: applies markers only at located blocks and leaves the rest untouched", () => {
  const next = applyCachePlan(params, plan, { system: { kind: "system", index: 1 }, u1: { kind: "message", message: 0, content: 0 } });
  const system = next.system as Array<{ cache_control?: unknown }>;
  expect(system[0]?.cache_control).toBeUndefined();
  expect(system[1]?.cache_control).toEqual({ type: "ephemeral", ttl: "1h" });
  const first = next.messages[0]!.content as Array<{ cache_control?: unknown }>;
  expect(first[0]?.cache_control).toEqual({ type: "ephemeral", ttl: "5m" });
  const second = next.messages[1]!.content as Array<{ cache_control?: unknown }>;
  expect(second[0]?.cache_control).toBeUndefined();
  expect(second[1]?.cache_control).toBeUndefined();
});

test("wire-hook: the leading identity block never receives a marker when it is protected", () => {
  const next = applyCachePlan(params, plan, { system: { kind: "system", index: 0 } }, { protectLeadingSystem: 1 });
  const system = next.system as Array<{ text: string; cache_control?: unknown }>;
  expect(system[0]?.cache_control).toBeUndefined();
  expect(system[0]?.text).toBe("sys-a");
  expect(system.length).toBe(2);
});

test("wire-hook: does not mutate the input params", () => {
  const before = JSON.stringify(params);
  applyCachePlan(params, plan, { system: { kind: "system", index: 0 } });
  expect(JSON.stringify(params)).toBe(before);
});
