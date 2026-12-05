// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/sdk/tests/streaming.test.ts
// Responsibility:   Moduł streaming.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { LineDecoder, SseDecoder, iterateSse } from "@danaco-code-cli/sdk/sse.ts";
import { Stream, CONSUMED_STREAM_MESSAGE } from "@danaco-code-cli/sdk/stream.ts";
import { parsePartialJson, tokenize } from "@danaco-code-cli/sdk/partial-json.ts";
import { MessageStream, reduceSnapshot, JSON_BUFFER } from "@danaco-code-cli/sdk/message-accumulator.ts";
import type { Snapshot } from "@danaco-code-cli/sdk/message-accumulator.ts";
import type { StreamEvent } from "@danaco-code-cli/sdk/stream-events.ts";
import { ApiError } from "@danaco-code-cli/sdk/errors.ts";

function chunked(parts: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const part of parts) controller.enqueue(encoder.encode(part));
      controller.close();
    },
  });
}

async function collect(stream: ReadableStream<Uint8Array>) {
  const events = [];
  for await (const event of iterateSse(stream)) events.push(event);
  return events;
}

test("SseDecoder strips a BOM from every line, keeps comments only in raw, ignores unknown fields and lets the last event name win", () => {
  const decoder = new SseDecoder();
  expect(decoder.decode("\ufeffevent: a")).toBeNull();
  expect(decoder.decode(": comment")).toBeNull();
  expect(decoder.decode("id: 7")).toBeNull();
  expect(decoder.decode("event: b")).toBeNull();
  expect(decoder.decode("data:  two spaces")).toBeNull();
  expect(decoder.decode("data")).toBeNull();
  const event = decoder.decode("");
  expect(event).toEqual({ event: "b", data: " two spaces\n", raw: ["event: a", ": comment", "id: 7", "event: b", "data:  two spaces", "data"] });
  expect(decoder.decode("")).toBeNull();
});

test("LineDecoder handles LF, CR and CRLF endings split across chunks and flushes the remainder", () => {
  const decoder = new LineDecoder();
  expect(decoder.decode("a\r")).toEqual([]);
  expect(decoder.decode("\nb\rc\nd")).toEqual(["a", "b", "c"]);
  expect(decoder.flush()).toEqual(["d"]);
  const second = new LineDecoder();
  expect(second.decode("x\r")).toEqual([]);
  expect(second.flush()).toEqual(["x", ""]);
  expect(new LineDecoder().decode(null)).toEqual([]);
});

test("iterateSse loses a final event without a blank line but a trailing lone CR still closes the pending event", async () => {
  const lost = await collect(chunked(["event: message_stop\ndata: {}\n\n", "event: ping\ndata: {}"]));
  expect(lost.map((event) => event.event)).toEqual(["message_stop"]);
  const kept = await collect(chunked(["event: ping\ndata: {}\n", "\r"]));
  expect(kept.map((event) => event.event)).toEqual(["ping"]);
  const split = await collect(chunked(["event: a\r", "\ndata: 1\r\n\r\n"]));
  expect(split).toEqual([{ event: "a", data: "1", raw: ["event: a", "data: 1"] }]);
});

test("Stream.fromSSEResponse parses known events, skips ping, ignores unknown names, raises ApiError on error events and refuses a second iteration", async () => {
  const body =
    'event: message_start\ndata: {"type":"message_start"}\n\nevent: ping\ndata: {}\n\nevent: mystery\ndata: {"x":1}\n\nevent: session.updated\ndata: {"type":"session.updated"}\n\nevent: completion\ndata: {"completion":"hi"}\n\n';
  const stream = Stream.fromSSEResponse<Record<string, unknown>>(new Response(body), new AbortController());
  const items = [];
  for await (const item of stream) items.push(item);
  expect(items).toEqual([{ type: "message_start" }, { type: "session.updated" }, { completion: "hi" }]);
  expect(() => stream[Symbol.asyncIterator]()).toThrow(CONSUMED_STREAM_MESSAGE);
  const failing = Stream.fromSSEResponse(
    new Response('event: error\ndata: {"type":"error","error":{"type":"overloaded_error","message":"busy"}}\n\n', { headers: { "request-id": "r1" } }),
    new AbortController(),
  );
  let caught: unknown;
  try {
    for await (const _item of failing) void _item;
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ApiError);
  expect((caught as ApiError).type).toBe("overloaded_error");
  expect((caught as ApiError).status).toBeNull();
  expect((caught as ApiError).requestId).toBe("r1");
});

test("Stream.tee shares one source between two consumers and toReadableStream emits NDJSON", async () => {
  const source = new Stream<number>(async function* () {
    yield 1;
    yield 2;
  }, new AbortController());
  const [left, right] = source.tee();
  const leftValues = [];
  for await (const value of left) leftValues.push(value);
  const rightValues = [];
  for await (const value of right) rightValues.push(value);
  expect(leftValues).toEqual([1, 2]);
  expect(rightValues).toEqual([1, 2]);
  const ndjson = new Stream<{ a: number }>(async function* () {
    yield { a: 1 };
    yield { a: 2 };
  }, new AbortController()).toReadableStream();
  const text = await new Response(ndjson).text();
  expect(text).toBe('{"a":1}\n{"a":2}\n');
  const parsed = [];
  for await (const item of Stream.fromReadableStream<{ a: number }>(chunked(['{"a":1}\n{"a":', "2}"]), new AbortController())) parsed.push(item);
  expect(parsed).toEqual([{ a: 1 }, { a: 2 }]);
});

test("parsePartialJson trims dangling values after commas or braces, closes open brackets and keeps numbers after a colon", () => {
  expect(parsePartialJson("[1,2")).toEqual([1]);
  expect(parsePartialJson('{"a"')).toEqual({});
  expect(parsePartialJson('["a","b')).toEqual(["a"]);
  expect(parsePartialJson('{"a":1')).toEqual({ a: 1 });
  expect(parsePartialJson('{"a":12')).toEqual({ a: 12 });
  expect(parsePartialJson('{"a":12.')).toEqual({});
  expect(parsePartialJson('{"path":"/tmp/x","n":tru')).toEqual({ path: "/tmp/x" });
  expect(parsePartialJson('{"a":[1,{"b":"c\\"q')).toEqual({ a: [1, {}] });
  expect(tokenize('{"k": -1.5e+3, "t": true}').map((token) => token.value)).toEqual(["{", "k", ":", "-1.5e+3", ",", "t", ":", "true", "}"]);
});

const start: StreamEvent = {
  type: "message_start",
  message: {
    id: "m",
    type: "message",
    role: "assistant",
    model: "danaco-haiku-4-5",
    content: [],
    stop_reason: null,
    stop_sequence: null,
    usage: { input_tokens: 5, output_tokens: 1, cache_creation_input_tokens: 2, cache_read_input_tokens: 3, service_tier: "standard" },
  },
};

test("reduceSnapshot enforces event order with literal messages, builds tool input from partial JSON, and copies usage fields only when present", () => {
  const noop = () => {};
  expect(() => reduceSnapshot(undefined, { type: "message_stop" }, noop)).toThrow('Unexpected event order, got message_stop before "message_start"');
  let snapshot = reduceSnapshot(undefined, start, noop) as Snapshot;
  expect(() => reduceSnapshot(snapshot, start, noop)).toThrow('Unexpected event order, got message_start before receiving "message_stop"');
  snapshot = reduceSnapshot(snapshot, { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "t", name: "read", input: {} } }, noop) as Snapshot;
  snapshot = reduceSnapshot(snapshot, { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: '{"path":"/a' } }, noop) as Snapshot;
  const block = snapshot.content[0] as { input: Record<string, unknown>; [JSON_BUFFER]?: string };
  expect(block.input).toEqual({});
  expect(Object.keys(block)).toEqual(["type", "id", "name", "input"]);
  snapshot = reduceSnapshot(snapshot, { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: '",' } }, noop) as Snapshot;
  expect((snapshot.content[0] as { input: unknown }).input).toEqual({ path: "/a" });
  snapshot = reduceSnapshot(snapshot, { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: '"n":1}' } }, noop) as Snapshot;
  snapshot = reduceSnapshot(snapshot, { type: "content_block_stop", index: 0 }, noop) as Snapshot;
  expect((snapshot.content[0] as { input: unknown }).input).toEqual({ path: "/a", n: 1 });
  snapshot = reduceSnapshot(
    snapshot,
    { type: "message_delta", delta: { stop_reason: "tool_use", stop_sequence: null }, usage: { output_tokens: 9, cache_read_input_tokens: null, iterations: 2 } },
    noop,
  ) as Snapshot;
  expect(snapshot.usage).toEqual({ input_tokens: 5, output_tokens: 9, cache_creation_input_tokens: 2, cache_read_input_tokens: 3, service_tier: "standard", iterations: 2 });
  expect(snapshot.stop_reason).toBe("tool_use");
  const errors: string[] = [];
  let broken = reduceSnapshot(undefined, start, (message) => errors.push(message)) as Snapshot;
  broken = reduceSnapshot(broken, { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "t", name: "x", input: {} } }, (m) => errors.push(m)) as Snapshot;
  broken = reduceSnapshot(broken, { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: "}}{" } }, (m) => errors.push(m)) as Snapshot;
  broken = reduceSnapshot(broken, { type: "content_block_stop", index: 0 }, (m) => errors.push(m)) as Snapshot;
  expect(errors[0]?.startsWith("Unable to parse tool parameter JSON from model. Please retry your request or adjust your prompt. Error: ")).toBe(true);
  expect((broken.content[0] as { input: unknown }).input).toEqual({});
});

test("MessageStream emits derived events, resolves finalMessage and finalText, and reports the literal error when no text block exists", async () => {
  const stream = new MessageStream((model) => model.replace("danaco-", "claude-"));
  const texts: string[] = [];
  const blocks: string[] = [];
  stream.on("text", (delta) => texts.push(delta));
  stream.on("contentBlock", (block) => blocks.push(block.type));
  const finalPromise = stream.finalMessage();
  stream.push(start);
  stream.push({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
  stream.push({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Hel" } });
  stream.push({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "lo" } });
  stream.push({ type: "content_block_stop", index: 0 });
  stream.push({ type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 2 } });
  stream.push({ type: "message_stop" });
  stream.finish();
  const final = await finalPromise;
  expect(final.model_upstream).toBe("claude-haiku-4-5");
  expect(await stream.finalText()).toBe("Hello");
  expect(texts).toEqual(["Hel", "lo"]);
  expect(blocks).toEqual(["text"]);
  expect(stream.ended).toBe(true);
  const empty = new MessageStream((model) => model);
  empty.push(start);
  empty.push({ type: "message_stop" });
  empty.finish();
  await expect(empty.finalText()).rejects.toThrow("stream ended without producing a content block with type=text");
  const none = new MessageStream((model) => model);
  none.finish();
  await expect(none.finalMessage()).rejects.toThrow("stream ended without producing a Message with role=assistant");
  const aborted = new MessageStream((model) => model);
  const abortEvents: string[] = [];
  aborted.on("abort", () => abortEvents.push("abort"));
  aborted.fail(Object.assign(new Error("x"), { name: "AbortError" }));
  expect(aborted.aborted).toBe(true);
  expect(abortEvents).toEqual(["abort"]);
  await expect(aborted.done()).rejects.toBeDefined();
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
