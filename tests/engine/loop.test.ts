// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy pętli rozmowy: tury, wywołania narzędzi, limit tur, pauza tury, kompaktacja historii ze
// wskazówkami planu cache i jedno ponowienie po odmowie.

import { expect, test } from "bun:test";
import { runLoop } from "../../src/engine/index.ts";
import type { CompactionOutcome, LoopOptions, PrepareRequest, RequestRecovery, SentRequest, ToolCall } from "../../src/engine/index.ts";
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

function heavy(content: ContentBlock[], stop: StopReason, cacheRead: number): Message {
  const reply = message(content, stop);
  reply.usage = { input_tokens: 10, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: cacheRead };
  return reply;
}

test("the history is replaced by a model summary once the context passes the compaction threshold", async () => {
  const seen: MessageCreateParams[] = [];
  const compacted: number[] = [];
  const replies = [
    heavy([{ type: "tool_use", id: "tool-1", name: "Read", input: {} }], "tool_use", 900),
    message([{ type: "text", text: "the summary text" }], "end_turn"),
    message([{ type: "text", text: "final" }], "end_turn"),
  ];
  const opts = options(replies, seen, {
    compaction: { thresholdTokens: 500, maxTokens: 50, prompt: "summarize please" },
    events: { compacted: (before) => compacted.push(before) },
  });
  const result = await runLoop(opts);
  expect(result.end).toBe("completed");
  expect(compacted).toEqual([920]);
  expect(seen[1]?.messages.at(-1)).toEqual({ role: "user", content: "summarize please" });
  expect(seen[1]?.max_tokens).toBe(50);
  expect(seen[2]?.messages[0]?.content).toContain("the summary text");
  expect(seen[2]?.messages[0]?.role).toBe("user");
});

test("no compaction happens below the threshold or when it is switched off", async () => {
  const below: MessageCreateParams[] = [];
  await runLoop(options([heavy([{ type: "text", text: "a" }], "end_turn", 100)], below, { compaction: { thresholdTokens: 500, maxTokens: 50, prompt: "s" } }));
  expect(below.length).toBe(1);
  const off: MessageCreateParams[] = [];
  await runLoop(options([heavy([{ type: "text", text: "a" }], "end_turn", 9000)], off, { compaction: { thresholdTokens: 0, maxTokens: 50, prompt: "s" } }));
  expect(off.length).toBe(1);
});

test("the compaction request shares the turn prefix and asks the cache plan to skip its own write", async () => {
  const seen: MessageCreateParams[] = [];
  const hints: PrepareRequest[] = [];
  const outcomes: CompactionOutcome[] = [];
  const sent: SentRequest[] = [];
  const replies = [heavy([{ type: "text", text: "a" }], "end_turn", 900), message([{ type: "text", text: "the summary text" }], "end_turn")];
  const opts = options(replies, seen, {
    compaction: { thresholdTokens: 500, maxTokens: 50, prompt: "summarize please" },
    prepare: (params, request) => {
      hints.push(request);
      return params;
    },
    events: { compaction: (outcome) => outcomes.push(outcome), request: (request) => sent.push(request) },
  });
  await runLoop(opts);
  expect(hints).toEqual([{}, { querySource: "compact", skipCacheWrite: true }]);
  expect(seen[1]?.tools).toEqual(seen[0]?.tools);
  expect(seen[1]?.system).toBe(seen[0]?.system);
  expect(outcomes).toEqual([{ mode: "shared" }]);
  expect(sent.map((request) => [request.requestId, request.request])).toEqual([
    ["request-1", {}],
    ["request-2", { querySource: "compact", skipCacheWrite: true }],
  ]);
});

test("a recovery step gives exactly one retry with its request and passes the api_system consent and scope refusal to the plan", async () => {
  const seen: MessageCreateParams[] = [];
  const hints: PrepareRequest[] = [];
  const retried: string[] = [];
  let calls = 0;
  const reply = scripted([message([{ type: "text", text: "done" }], "end_turn")], seen);
  const recovery: RequestRecovery = {
    canMarkApiSystem: () => false,
    scopeRefused: () => true,
    adjust: (params) => params,
    recover: (_error, params) => (calls === 1 ? { ...params, betas: ["retry"] } : undefined),
    retried: (requestId) => retried.push(requestId),
  };
  const opts = options([], seen, {
    send: (params, signal) => {
      calls++;
      if (calls === 1) throw new Error("rejected");
      return reply(params, signal);
    },
    prepare: (params, request) => {
      hints.push(request);
      return params;
    },
    recovery,
  });
  const result = await runLoop(opts);
  expect(result.end).toBe("completed");
  expect(seen.map((params) => params.betas)).toEqual([["retry"]]);
  expect(hints).toEqual([{ canMarkApiSystem: false, scopeRefused: true }]);
  expect(retried).toEqual(["request-1"]);
  let attempts = 0;
  const failing = options([], [], {
    send: () => {
      attempts++;
      throw new Error("rejected again");
    },
    recovery: { ...recovery, recover: (_error, params) => params },
  });
  await expect(runLoop(failing)).rejects.toThrow("rejected again");
  expect(attempts).toBe(2);
});
