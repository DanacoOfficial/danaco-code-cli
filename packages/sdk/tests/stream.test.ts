// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/sdk/tests/stream.test.ts
// Responsibility:   Moduł stream.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { AuthenticationError, RateLimitError, generateError } from "@danaco-code-cli/sdk/errors.ts";
import { newAuthFlags, shouldRetry } from "@danaco-code-cli/sdk/retry.ts";
import { retryAfterMs } from "@danaco-code-cli/sdk/retry-after.ts";
import { retryDelayMs } from "@danaco-code-cli/sdk/retry-delay.ts";
import { iterateSse } from "@danaco-code-cli/sdk/sse.ts";
import { MessageAccumulator } from "@danaco-code-cli/sdk/message-accumulator.ts";
import { envelope } from "@danaco-code-cli/sdk/envelope.ts";
import type { StreamEvent } from "@danaco-code-cli/sdk/stream-events.ts";

test("generateError maps each HTTP status to its error class, exposes requestId from the response headers, and serialises without the Headers object", () => {
  const headers = new Headers({ "request-id": "req_1" });
  const error = generateError(429, { error: { type: "rate_limit_error", message: "slow down" } }, headers);
  expect(error).toBeInstanceOf(RateLimitError);
  expect(error.message).toBe('429 {"error":{"type":"rate_limit_error","message":"slow down"}}');
  expect(error.toJSON()).toEqual({
    status: 429,
    requestId: "req_1",
    workspaceId: null,
    type: "rate_limit_error",
    message: '429 {"error":{"type":"rate_limit_error","message":"slow down"}}',
    retryable: true,
  });
  expect(Object.keys(error).includes("headers")).toBe(false);
  expect(generateError(401, null, headers)).toBeInstanceOf(AuthenticationError);
  expect(generateError(503, null, headers).retryable).toBe(true);
  expect(generateError(503, null, undefined).constructor.name).toBe("ConnectionError");
});

test("shouldRetry refreshes once after a 401 on a cached token, obeys the x-should-retry header first, and retries on 408, 409, 429 and 5xx", () => {
  const flags = newAuthFlags();
  flags.usedTokenCache = true;
  expect(shouldRetry(401, new Headers(), flags)).toEqual({ retry: true, invalidateToken: true });
  expect(shouldRetry(401, new Headers(), flags)).toEqual({ retry: false, invalidateToken: false });
  expect(shouldRetry(400, new Headers({ "x-should-retry": "true" }), newAuthFlags()).retry).toBe(true);
  expect(shouldRetry(500, new Headers({ "x-should-retry": "false" }), newAuthFlags()).retry).toBe(false);
  for (const status of [408, 409, 429, 500, 599]) expect(shouldRetry(status, new Headers(), newAuthFlags()).retry).toBe(true);
  expect(shouldRetry(404, new Headers(), newAuthFlags()).retry).toBe(false);
});

test("retryAfterMs reads retry-after-ms, then retry-after in seconds or as an HTTP date, and rejects values outside the allowed range", () => {
  const now = Date.parse("2026-01-01T00:00:00Z");
  expect(retryAfterMs(new Headers({ "retry-after-ms": "1500" }), now)).toBe(1500);
  expect(retryAfterMs(new Headers({ "retry-after": "2" }), now)).toBe(2000);
  expect(retryAfterMs(new Headers({ "retry-after": "Thu, 01 Jan 2026 00:00:05 GMT" }), now)).toBe(5000);
  expect(retryAfterMs(new Headers({ "retry-after": "-3" }), now)).toBeUndefined();
  expect(retryAfterMs(new Headers(), now)).toBeUndefined();
  expect(retryAfterMs(new Headers({ "retry-after-ms": "0", "retry-after": "3" }), now)).toBe(3000);
  expect(retryAfterMs(new Headers({ "retry-after-ms": "9999999999999", "retry-after": "3" }), now)).toBeUndefined();
  expect(retryAfterMs(new Headers({ "retry-after": "21 Oct 2015 07:28:00 GMT" }), now)).toBe(21000);
});

test("retryDelayMs doubles the base delay per attempt up to the cap and scales it by a jitter factor between 0.75 and 1.0", () => {
  const base = { maxRetries: 2, baseSeconds: 0.5, capSeconds: 8, jitterMin: 0.75, jitterMax: 1 };
  expect(retryDelayMs({ ...base, retriesRemaining: 2, random: () => 0 })).toBe(500);
  expect(retryDelayMs({ ...base, retriesRemaining: 1, random: () => 0 })).toBe(1000);
  expect(retryDelayMs({ ...base, retriesRemaining: 2, random: () => 1 })).toBe(375);
  expect(retryDelayMs({ ...base, maxRetries: 10, retriesRemaining: 0, random: () => 0 })).toBe(8000);
});

function streamOf(text: string): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  return new ReadableStream({
    start(controller) {
      for (let i = 0; i < bytes.length; i += 7) controller.enqueue(bytes.slice(i, i + 7));
      controller.close();
    },
  });
}

const RAW = [
  'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_1","type":"message","role":"assistant","model":"danaco-haiku-4-5","content":[],"stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":10,"output_tokens":1,"cache_creation_input_tokens":0,"cache_read_input_tokens":8}}}\n\n',
  'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
  'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hel"}}\n\n',
  'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"lo"}}\n\n',
  'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
  'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"tu_1","name":"read","input":{}}}\n\n',
  'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"path\\":"}}\n\n',
  'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"\\"/a\\"}"}}\n\n',
  'event: content_block_stop\ndata: {"type":"content_block_stop","index":1}\n\n',
  'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use","stop_sequence":null},"usage":{"output_tokens":12}}\n\n',
  "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n",
].join("");

test("iterateSse decodes a fragmented server-sent event stream and MessageAccumulator rebuilds the final message from the deltas", async () => {
  const acc = new MessageAccumulator((model) => model.replace("danaco-", "claude-"));
  const events: string[] = [];
  const texts: string[] = [];
  acc.signals.text.subscribe((delta) => texts.push(delta));
  for await (const sse of iterateSse(streamOf(RAW))) {
    const event = JSON.parse(sse.data) as StreamEvent;
    events.push(event.type);
    acc.push(event);
  }
  expect(events).toEqual([
    "message_start",
    "content_block_start",
    "content_block_delta",
    "content_block_delta",
    "content_block_stop",
    "content_block_start",
    "content_block_delta",
    "content_block_delta",
    "content_block_stop",
    "message_delta",
    "message_stop",
  ]);
  const message = acc.finalMessage();
  expect(acc.finalText()).toBe("Hello");
  expect(texts).toEqual(["Hel", "lo"]);
  expect(message.model_upstream).toBe("claude-haiku-4-5");
  expect(message.content[1]).toEqual({ type: "tool_use", id: "tu_1", name: "read", input: { path: "/a" } });
  expect(message.stop_reason).toBe("tool_use");
  expect(message.usage).toEqual({ input_tokens: 10, output_tokens: 12, cache_creation_input_tokens: 0, cache_read_input_tokens: 8 });
  const wrapped = envelope({ requestId: "r1", model: message.model, modelUpstream: message.model_upstream, attempt: 0 }, { type: "message_stop" });
  expect(wrapped).toEqual({ request_id: "r1", model: "danaco-haiku-4-5", model_upstream: "claude-haiku-4-5", attempt: 0, event: { type: "message_stop" } });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
