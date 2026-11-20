// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy wspólnego prefiksu cache przy kompaktacji: zachowanie narzędzi i systemu tury.

import { expect, test } from "bun:test";
import { resolveCacheKeys } from "../../src/cache/keys.ts";
import { compactionRequestParams } from "../../src/cache/compact-prefix.ts";
import { createCachePort } from "../../src/cache/port.ts";
import type { PipelineContext } from "../../src/engine/pipeline-ports.ts";
import type { MessageParam, ToolDefinition } from "../../src/sdk/types.ts";

const tools: ToolDefinition[] = [
  { name: "Read", input_schema: { type: "object" } },
  { name: "Write", input_schema: { type: "object" } },
];

const history: MessageParam[] = [
  { role: "user", content: "first" },
  { role: "assistant", content: "second" },
];

function context(): PipelineContext {
  return { querySource: "sdk", subscriber: false, usingOverage: false } as unknown as PipelineContext;
}

test("compact-prefix: compaction request carries the turn tools, system and the summary prompt", () => {
  const request = compactionRequestParams({ model: "o1", maxTokens: 512, system: "You are a coding agent.", history, prompt: "Summarize", tools });
  expect(request.tools).toBe(tools);
  expect(request.system).toBe("You are a coding agent.");
  expect(request.max_tokens).toBe(512);
  expect(request.messages).toHaveLength(history.length + 1);
  expect(request.messages.at(-1)).toEqual({ role: "user", content: "Summarize" });
});

test("compact-prefix: omitted tools stay absent so the regression without a prefix is explicit", () => {
  const request = compactionRequestParams({ model: "o1", maxTokens: 512, system: "S", history, prompt: "Summarize" });
  expect(request.tools).toBeUndefined();
});

test("compact-prefix: the tool prefix matches the live turn once both pass through prepare", () => {
  const keys = resolveCacheKeys({});
  const port = createCachePort(keys);
  const turn = { model: "o1", max_tokens: 100, system: "S", tools, messages: history };
  const compaction = compactionRequestParams({ model: "o1", maxTokens: 512, system: "S", history, prompt: "Summarize", tools });
  const turnTools = port.prepare(turn, context()).params.tools;
  const compactionTools = port.prepare(compaction, context()).params.tools;
  expect(JSON.stringify(compactionTools)).toBe(JSON.stringify(turnTools));
  expect(JSON.stringify(turnTools)).toContain("cache_control");
});
