// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy pętli rozmowy: tury, wywołania narzędzi, limit tur, pauza tury i kompaktacja historii.

import { expect, test } from "bun:test";
import { compactBoundary } from "../../src/core/compaction.ts";
import { runLoop } from "../../src/engine/index.ts";
import type { LoopCompaction, LoopOptions, ToolCall } from "../../src/engine/index.ts";
import type { CompactionOutcome } from "../../src/engine/compactor.ts";
import { ApiError } from "../../src/sdk/errors.ts";
import type { MessageStreamResult } from "../../src/sdk/messages.ts";
import type { ContentBlock, Message, MessageCreateParams, StopReason } from "../../src/sdk/types.ts";

function message(content: ContentBlock[], stop: StopReason): Message {
  return {
    id: "msg",
    type: "message",
    role: "assistant",
    model: "test-model",
    model_upstream: "test-model",
    content,
    stop_reason: stop,
    stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: null, cache_read_input_tokens: null },
  };
}

function scripted(replies: Message[], seen: MessageCreateParams[]): LoopOptions["send"] {
  let index = 0;
  return (params) => {
    seen.push(structuredClone(params));
    const reply = replies[index++] ?? message([{ type: "text", text: "extra" }], "end_turn");
    const text = reply.content.find((block) => block.type === "text");
    const events = text && text.type === "text"
      ? [{ request_id: "r", model: "m", model_upstream: "m", attempt: 1, event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: text.text } } }]
      : [];
    return {
      requestId: `request-${index}`,
      async *[Symbol.asyncIterator]() {
        for (const event of events) yield event;
      },
      finalMessage: async () => reply,
    } as unknown as MessageStreamResult;
  };
}

function options(replies: Message[], seen: MessageCreateParams[], overrides: Partial<LoopOptions> = {}): LoopOptions {
  return {
    model: "test-model",
    maxTokens: 100,
    maxTurns: 5,
    system: "system prompt",
    tools: [{ name: "Read", description: "read", input_schema: { type: "object" } }],
    history: [{ role: "user", content: "hello" }],
    send: scripted(replies, seen),
    execute: async (call: ToolCall) => ({ content: `ran ${call.name} with ${JSON.stringify(call.input)}`, isError: false }),
    signal: new AbortController().signal,
    ...overrides,
  };
}

test("a reply without tool calls completes the turn after one request and streams the text", async () => {
  const seen: MessageCreateParams[] = [];
  const texts: string[] = [];
  const opts = options([message([{ type: "text", text: "hi there" }], "end_turn")], seen, { events: { text: (delta) => texts.push(delta) } });
  const result = await runLoop(opts);
  expect(result.end).toBe("completed");
  expect(result.turns).toBe(1);
  expect(texts).toEqual(["hi there"]);
  expect(seen[0]?.system).toBe("system prompt");
  expect(seen[0]?.tools?.[0]?.name).toBe("Read");
  expect(opts.history.at(-1)).toEqual({ role: "assistant", content: [{ type: "text", text: "hi there" }] });
});

test("a tool call is executed and its result is sent back before the final answer", async () => {
  const seen: MessageCreateParams[] = [];
  const replies = [
    message([{ type: "tool_use", id: "tool-1", name: "Read", input: { path: "a.txt" } }], "tool_use"),
    message([{ type: "text", text: "done" }], "end_turn"),
  ];
  const ended: string[] = [];
  const result = await runLoop(options(replies, seen, { events: { toolEnd: (call, outcome) => ended.push(call.name + ":" + outcome.content) } }));
  expect(result.end).toBe("completed");
  expect(result.turns).toBe(2);
  expect(ended).toEqual(['Read:ran Read with {"path":"a.txt"}']);
  const second = seen[1]?.messages ?? [];
  expect(second.at(-1)).toEqual({
    role: "user",
    content: [{ type: "tool_result", tool_use_id: "tool-1", content: 'ran Read with {"path":"a.txt"}' }],
  });
});

test("a failing tool is reported to the model as an error result", async () => {
  const seen: MessageCreateParams[] = [];
  const replies = [
    message([{ type: "tool_use", id: "tool-1", name: "Bash", input: { command: "ls" } }], "tool_use"),
    message([{ type: "text", text: "ok" }], "end_turn"),
  ];
  await runLoop(options(replies, seen, { execute: async () => ({ content: "permission denied", isError: true }) }));
  expect(seen[1]?.messages.at(-1)).toEqual({
    role: "user",
    content: [{ type: "tool_result", tool_use_id: "tool-1", content: "permission denied", is_error: true }],
  });
});

test("the loop stops at the turn limit when the model keeps calling tools", async () => {
  const seen: MessageCreateParams[] = [];
  const looping = message([{ type: "tool_use", id: "tool-1", name: "Read", input: {} }], "tool_use");
  const result = await runLoop(options([looping, looping, looping], seen, { maxTurns: 2 }));
  expect(result.end).toBe("max_turns");
  expect(seen.length).toBe(2);
});

test("a paused turn is continued with another request instead of being reported as completed", async () => {
  const seen: MessageCreateParams[] = [];
  const paused = message([{ type: "text", text: "partial" }], "pause_turn");
  const opts = options([paused, message([{ type: "text", text: "finished" }], "end_turn")], seen);
  const result = await runLoop(opts);
  expect(result.end).toBe("completed");
  expect(result.turns).toBe(2);
  expect(seen.length).toBe(2);
  expect(seen[1]?.messages.at(-1)).toEqual({ role: "assistant", content: [{ type: "text", text: "partial" }] });
});

test("a paused turn that never finishes ends at the turn limit", async () => {
  const seen: MessageCreateParams[] = [];
  const paused = message([{ type: "text", text: "partial" }], "pause_turn");
  const result = await runLoop(options([paused, paused, paused], seen, { maxTurns: 2 }));
  expect(result.end).toBe("max_turns");
  expect(seen.length).toBe(2);
});

test("an aborted signal stops the loop before the next request", async () => {
  const seen: MessageCreateParams[] = [];
  const controller = new AbortController();
  controller.abort();
  const result = await runLoop(options([], seen, { signal: controller.signal }));
  expect(result.end).toBe("aborted");
  expect(seen.length).toBe(0);
});

test("the prepare step can change the request just before it is sent", async () => {
  const seen: MessageCreateParams[] = [];
  await runLoop(
    options([message([{ type: "text", text: "x" }], "end_turn")], seen, { prepare: (params) => ({ ...params, betas: ["prepared"] }) }),
  );
  expect(seen[0]?.betas).toEqual(["prepared"]);
});

function outcomeStub(): CompactionOutcome {
  return {
    boundary: compactBoundary("auto", 900, { messagesSummarized: 2 }, "boundary-1", "2026-01-01T00:00:00.000Z"),
    summary: { role: "user", content: "summary" },
    kept: [],
    attachments: [],
    trigger: "auto",
    preTokens: 900,
    postTokens: 10,
    usage: undefined,
    ptlAttempts: 0,
    replacedByHook: false,
    keptRange: undefined,
  };
}

function recordingCompaction(calls: string[], script: Partial<Pick<LoopCompaction, "before" | "overflow">> = {}): LoopCompaction {
  return {
    started: () => void calls.push("started"),
    before: async (base) => {
      calls.push("before:" + String(base.history.length));
      return script.before ? script.before(base) : {};
    },
    observed: (reply) => void calls.push("observed:" + String(reply.stop_reason)),
    continued: () => void calls.push("continued"),
    overflow: async (base) => {
      calls.push("overflow");
      return script.overflow ? script.overflow(base) : undefined;
    },
  };
}

const PROMPT_TOO_LONG = { type: "error", error: { type: "invalid_request_error", message: "prompt is too long: 210000 tokens > 200000 maximum" } };

/** Pierwsze `failures` żądań kończy się błędem 400 `prompt is too long`, kolejne odpowiadają tekstem. */
function overflowing(failures: number, seen: MessageCreateParams[]): LoopOptions["send"] {
  const reply = scripted([message([{ type: "text", text: "after" }], "end_turn")], []);
  return (params, signal) => {
    seen.push(structuredClone(params));
    if (seen.length > failures) return reply(params, signal);
    return {
      requestId: "failed",
      async *[Symbol.asyncIterator]() {
        throw new ApiError(400, PROMPT_TOO_LONG, undefined, false);
      },
      finalMessage: async () => message([], "end_turn"),
    } as unknown as MessageStreamResult;
  };
}

test("the compaction step runs before every request, after every reply and after tool results", async () => {
  const calls: string[] = [];
  const replies = [message([{ type: "tool_use", id: "tool-1", name: "Read", input: {} }], "tool_use"), message([{ type: "text", text: "done" }], "end_turn")];
  await runLoop(options(replies, [], { compaction: recordingCompaction(calls) }));
  expect(calls).toEqual(["started", "before:1", "observed:tool_use", "continued", "before:3", "observed:end_turn"]);
});

test("a compaction before a request reaches the events and the request carries the compacted history", async () => {
  const seen: MessageCreateParams[] = [];
  const compacted: CompactionOutcome[] = [];
  const outcome = outcomeStub();
  const compaction = recordingCompaction([], {
    before: async (base) => {
      base.history.splice(0, base.history.length, { role: "user", content: "summary" });
      return { outcome };
    },
  });
  await runLoop(options([message([{ type: "text", text: "x" }], "end_turn")], seen, { compaction, events: { compacted: (next) => compacted.push(next) } }));
  expect(compacted).toEqual([outcome]);
  expect(seen[0]?.messages).toEqual([{ role: "user", content: "summary" }]);
});

test("a stop from the compaction step ends the loop without a request and carries the notice", async () => {
  const seen: MessageCreateParams[] = [];
  const compaction = recordingCompaction([], { before: async () => ({ stop: { end: "blocking_limit", notice: "Prompt is too long" } }) });
  const result = await runLoop(options([], seen, { compaction }));
  expect(result).toEqual({ end: "blocking_limit", turns: 0, last: undefined, notice: "Prompt is too long" });
  expect(seen.length).toBe(0);
});

test("prompt is too long in a turn request compacts once and repeats the request", async () => {
  const seen: MessageCreateParams[] = [];
  const calls: string[] = [];
  const compacted: CompactionOutcome[] = [];
  const compaction = recordingCompaction(calls, { overflow: async () => outcomeStub() });
  const result = await runLoop(options([], seen, { compaction, send: overflowing(1, seen), events: { compacted: (next) => compacted.push(next) } }));
  expect(result.end).toBe("completed");
  expect(seen.length).toBe(2);
  expect(calls.filter((call) => call === "overflow")).toHaveLength(1);
  expect(compacted).toHaveLength(1);
});

test("a second prompt is too long, or one without a compaction, ends the loop with the prompt_too_long reason", async () => {
  const seen: MessageCreateParams[] = [];
  const calls: string[] = [];
  const compaction = recordingCompaction(calls, { overflow: async () => outcomeStub() });
  const result = await runLoop(options([], seen, { compaction, send: overflowing(5, seen) }));
  expect(result).toEqual({ end: "prompt_too_long", turns: 0, last: undefined, notice: "Prompt is too long" });
  expect(seen.length).toBe(2);
  expect(calls.filter((call) => call === "overflow")).toHaveLength(1);
  const plain: MessageCreateParams[] = [];
  expect((await runLoop(options([], plain, { send: overflowing(5, plain) }))).end).toBe("prompt_too_long");
  expect(plain.length).toBe(1);
});
