// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy wzorca: treść żądania zgodna bajtowo z pierwowzorem poza polami cache_control.

import { expect, test } from "bun:test";
import { applyCachePlan, stripCacheControl } from "../../src/cache/wire-hook.ts";
import type { CachePlan } from "../../src/cache/allocator.ts";
import type { MessageCreateParams } from "../../src/sdk/types.ts";

const params: MessageCreateParams = {
  model: "o1",
  max_tokens: 256,
  system: [{ type: "text", text: "system prompt" }],
  tools: [{ name: "Read", description: "reads", input_schema: { type: "object", properties: {} } }],
  messages: [{ role: "user", content: [{ type: "text", text: "hello" }] }],
  betas: ["prompt-caching-2024-07-31"],
};

const plan: CachePlan = { breakpoints: [{ index: 0, blockId: "system", ttl: "5m" }], prefixHash: "p", totalTokens: 0, expectedGain: 0, reasons: [] };

test("golden: body is byte-identical to the original except for cache_control fields", () => {
  const applied = applyCachePlan(params, plan, { system: { kind: "system", index: 0 } });
  expect(JSON.stringify(stripCacheControl(applied))).toBe(JSON.stringify(stripCacheControl(params)));
  expect(applied.model).toBe(params.model);
  expect(JSON.stringify(applied.betas)).toBe(JSON.stringify(params.betas));
  expect(JSON.stringify(applied.tools)).toBe(JSON.stringify(params.tools));
});

test("golden: every emitted cache_control has the ephemeral type and a valid ttl", () => {
  const applied = applyCachePlan(params, plan, { system: { kind: "system", index: 0 } });
  const system = applied.system as Array<{ cache_control?: { type: string; ttl?: string } }>;
  for (const block of system)
    if (block.cache_control !== undefined) {
      expect(block.cache_control.type).toBe("ephemeral");
      expect(block.cache_control.ttl === "5m" || block.cache_control.ttl === "1h").toBe(true);
    }
});
