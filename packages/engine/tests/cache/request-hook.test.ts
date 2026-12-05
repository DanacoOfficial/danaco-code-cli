// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cache/request-hook.test.ts
// Responsibility:   Testy haka żądania: znaczniki cache na systemie i wiadomościach, definicje narzędzi bez znacznika, beta zasięgu oraz zachowanie pól.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { resolveCacheKeys } from "@danaco-code-cli/engine/cache/keys.ts";
import { applyRequestPlan } from "@danaco-code-cli/engine/cache/request-hook.ts";
import type { MessageCreateParams } from "@danaco-code-cli/sdk/types.ts";

/** Żądanie z systemem, dwoma narzędziami i trzema wiadomościami. */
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

test("leaves tool definitions without a marker and keeps request fields untouched", () => {
  const keys = resolveCacheKeys({});
  const input = request();
  const { params } = applyRequestPlan(input, keys);
  expect(params.model).toBe("o1");
  expect(params.max_tokens).toBe(100);
  expect(params.tools).toBe(input.tools);
  expect(params.tools?.every((tool) => tool.cache_control === undefined)).toBe(true);
});

test("adds the scope beta with caching on and omits it after a refusal or with caching off", () => {
  const scope = "prompt-caching-scope-2026-01-05";
  expect(applyRequestPlan(request(), resolveCacheKeys({})).params.betas).toEqual([scope]);
  expect(applyRequestPlan(request(), resolveCacheKeys({}), { scopeRefused: true }).params.betas).toBeUndefined();
  expect(applyRequestPlan(request(), resolveCacheKeys({ DANACO_CODE_CLI_CACHE_SIMULATE_PROXY: "1" })).params.betas).toBeUndefined();
});

test("places at least one marker in the messages and none beyond the breakpoint limit", () => {
  const keys = resolveCacheKeys({});
  const { params } = applyRequestPlan(request(), keys);
  const text = JSON.stringify({ system: params.system, tools: params.tools, messages: params.messages });
  const count = text.split('"cache_control"').length - 1;
  expect(count).toBeGreaterThanOrEqual(2);
  expect(count).toBeLessThanOrEqual(4);
});

test("is deterministic: the same input yields a byte-identical request", () => {
  const keys = resolveCacheKeys({});
  const first = JSON.stringify(applyRequestPlan(request(), keys).params);
  const second = JSON.stringify(applyRequestPlan(request(), keys).params);
  expect(second).toBe(first);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
