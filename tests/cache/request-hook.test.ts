// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy haka żądania: znaczniki cache na systemie, narzędziach i wiadomościach oraz zachowanie
// pól.

import { expect, test } from "bun:test";
import { resolveCacheKeys } from "../../src/cache/keys.ts";
import { applyRequestPlan } from "../../src/cache/request-hook.ts";
import type { MessageCreateParams } from "../../src/sdk/types.ts";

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

test("marks the last tool and keeps request fields untouched", () => {
  const keys = resolveCacheKeys({});
  const { params } = applyRequestPlan(request(), keys);
  expect(params.model).toBe("o1");
  expect(params.max_tokens).toBe(100);
  expect(params.tools?.[0]?.cache_control).toBeUndefined();
  expect(params.tools?.[1]?.cache_control?.type).toBe("ephemeral");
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
