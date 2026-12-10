// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/sdk/tests/client.test.ts
// Responsibility:   Moduł client.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { readSectorKeys } from "@danaco-code-cli/sdk/keys.ts";
import { Messages, calculateNonstreamingTimeoutMs, STREAMING_REQUIRED_MESSAGE } from "@danaco-code-cli/sdk/messages.ts";
import { Transport } from "@danaco-code-cli/sdk/transport.ts";
import type { AuthSource } from "@danaco-code-cli/sdk/transport.ts";
import { authSourceFor, createClient, needsRecreate, authIdentity } from "@danaco-code-cli/sdk/client.ts";
import { mergeBetas, parseCustomHeaders, splitAuthorization, withBetaFlag } from "@danaco-code-cli/sdk/gateway.ts";
import type { TokenProvider } from "@danaco-code-cli/sdk/client.ts";
import type { ResolvedAuth } from "@danaco-code-cli/sdk/client.ts";
import { StreamIdleTimeoutError, detectSuspend, streamIdleTimeoutMs, watchStream } from "@danaco-code-cli/sdk/stream-monitor.ts";
import type { Clock } from "@danaco-code-cli/shared/index.ts";

const keys = readSectorKeys({});

/** Funkcja tworzy dostawcę tokenu o stałej wartości dla testów klienta. */
function staticProvider(token: string, source: string): TokenProvider {
  return { source, getToken: async () => token, invalidate() {} };
}
const auth: AuthSource = { usesTokenCache: false, path: async () => ({ kind: "token", token: "T" }), invalidate() {} };

function fetchRecorder(responder: (url: string, init: RequestInit) => Response) {
  const calls: Array<{ url: string; init: RequestInit; body: string }> = [];
  const fetchFunction = async (url: string, init: RequestInit): Promise<Response> => {
    calls.push({ url, init, body: typeof init.body === "string" ? init.body : "" });
    return responder(url, init);
  };
  return { calls, fetchFunction };
}

const SSE =
  'event: message_start\ndata: {"type":"message_start","message":{"id":"m1","type":"message","role":"assistant","model":"danaco-haiku-4-5","content":[],"stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":3,"output_tokens":1,"cache_creation_input_tokens":null,"cache_read_input_tokens":null}}}\n\n' +
  'event: ping\ndata: {"type":"ping"}\n\n' +
  'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n' +
  'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hi"}}\n\n' +
  'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n' +
  'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":2}}\n\n' +
  'event: message_stop\ndata: {"type":"message_stop"}\n\n';

test("Messages.create posts the canonical body with betas in the header and maps the alias to model_upstream", async () => {
  const { calls, fetchFunction } = fetchRecorder(
    () =>
      new Response(
        '{"id":"m1","type":"message","role":"assistant","model":"danaco-haiku-4-5","content":[{"type":"text","text":"ok"}],"stop_reason":"end_turn","stop_sequence":null,"usage":{"input_tokens":1,"output_tokens":1,"cache_creation_input_tokens":null,"cache_read_input_tokens":null}}',
        { headers: { "content-type": "application/json" } },
      ),
  );
  const messages = new Messages(new Transport({ baseUrl: "https://api.danaco.test", keys, auth, fetch: fetchFunction }), keys);
  const message = await messages.create({ model: "danaco-haiku-4-5", max_tokens: 16, messages: [{ role: "user", content: "hi" }], betas: ["effort"] });
  expect(message.model_upstream).toBe("claude-haiku-4-5");
  expect(calls[0]?.url).toBe("https://api.danaco.test/v1/messages");
  expect(calls[0]?.body).toBe('{"model":"danaco-haiku-4-5","max_tokens":16,"messages":[{"role":"user","content":"hi"}],"stream":false}');
  expect((calls[0]?.init.headers as Record<string, string>)["anthropic-beta"]).toBe("oauth-2025-04-20,effort");
});

test("calculateNonstreamingTimeoutMs returns the default timeout and throws the literal message when max_tokens is too large", () => {
  expect(calculateNonstreamingTimeoutMs(1000, keys)).toBe(600000);
  expect(() => calculateNonstreamingTimeoutMs(21334, keys)).toThrow(STREAMING_REQUIRED_MESSAGE);
  expect(() => calculateNonstreamingTimeoutMs(100, keys, 50)).toThrow(STREAMING_REQUIRED_MESSAGE);
});

test("Messages.stream yields enveloped events with one request id, skips ping, and rebuilds the final message", async () => {
  const { calls, fetchFunction } = fetchRecorder(() => new Response(SSE, { headers: { "content-type": "text/event-stream" } }));
  const messages = new Messages(new Transport({ baseUrl: "https://api.danaco.test", keys, auth, fetch: fetchFunction }), keys);
  const stream = messages.stream({ model: "danaco-haiku-4-5", max_tokens: 8, messages: [{ role: "user", content: "hi" }] }, { requestId: "req-1" });
  const types: string[] = [];
  const ids = new Set<string>();
  for await (const enveloped of stream) {
    types.push(enveloped.event.type);
    ids.add(enveloped.request_id);
    expect(enveloped.model_upstream).toBe("claude-haiku-4-5");
    expect(enveloped.attempt).toBe(0);
  }
  expect(types).toEqual(["message_start", "content_block_start", "content_block_delta", "content_block_stop", "message_delta", "message_stop"]);
  expect([...ids]).toEqual(["req-1"]);
  expect(calls[0]?.body.endsWith(',"stream":true}')).toBe(true);
  expect((calls[0]?.init.headers as Record<string, string>)["x-danaco-request-id"]).toBe("req-1");
  expect(calls.length).toBe(1);
  const iterated = messages.stream({ model: "danaco-haiku-4-5", max_tokens: 8, messages: [{ role: "user", content: "hi" }] });
  for await (const _enveloped of iterated) void _enveloped;
  expect((await iterated.finalMessage()).content).toEqual([{ type: "text", text: "Hi" }]);
  expect(calls.length).toBe(2);
  const second = messages.stream({ model: "danaco-haiku-4-5", max_tokens: 8, messages: [{ role: "user", content: "hi" }] });
  const final = await second.finalMessage();
  expect(final.content).toEqual([{ type: "text", text: "Hi" }]);
  expect(final.usage.output_tokens).toBe(2);
});

test("createClient wires custom operator headers without authorization and detects when auth identity changes", async () => {
  const customKeys = readSectorKeys({ DANACO_CODE_CLI_SDK_CUSTOM_HEADERS: "X-Team: blue\nAuthorization: Bearer leak\nno-colon-line\n  X-Env : prod " });
  const { calls, fetchFunction } = fetchRecorder(() => new Response('{"input_tokens":2}', { headers: { "content-type": "application/json" } }));
  const resolved: ResolvedAuth = { kind: "token", provider: staticProvider("TOKEN-A", "env"), url: "https://api.danaco.test" };
  const client = await createClient({ keys: customKeys, auth: resolved, fetch: fetchFunction });
  await client.messages.countTokens({ model: "danaco-haiku-4-5", messages: [{ role: "user", content: "hi" }] });
  const headers = calls[0]?.init.headers as Record<string, string>;
  expect(headers["x-team"]).toBe("blue");
  expect(headers["x-env"]).toBe("prod");
  expect(headers.authorization).toBe("Bearer TOKEN-A");
  expect(calls[0]?.url).toBe("https://api.danaco.test/v1/messages/count_tokens");
  const same = await authIdentity(resolved);
  expect(needsRecreate(client.identity, same)).toBe(false);
  const rotated = await authIdentity({ kind: "token", provider: staticProvider("TOKEN-B", "env"), url: resolved.url });
  expect(needsRecreate(client.identity, rotated)).toBe(true);
  expect(JSON.stringify(client.identity).includes("TOKEN-A")).toBe(false);
  const keyed = authSourceFor({ kind: "apiKey", apiKey: "K", url: "u" });
  expect(await keyed.path()).toEqual({ kind: "apiKey", apiKey: "K" });
  expect(authSourceFor(resolved).usesTokenCache).toBe(false);
});

test("gateway helpers parse custom headers, split authorization, and append beta flags without duplicates", () => {
  expect(parseCustomHeaders("A: 1\nbroken\n B :2:3 ")).toEqual({ A: "1", B: "2:3" });
  expect(parseCustomHeaders(": orphan\n  : blank\nA: 1")).toEqual({ A: "1" });
  expect(splitAuthorization({ Authorization: "Bearer x", "X-Y": "z" })).toEqual({ value: "Bearer x", rest: { "X-Y": "z" } });
  expect(withBetaFlag(undefined, "f")).toBe("f");
  expect(withBetaFlag("a, b", "b")).toBe("a,b");
  expect(withBetaFlag("", "f")).toBe(",f");
  expect(mergeBetas(["a", "b"], ["b", "c", ""])).toEqual(["a", "b", "c"]);
});

test("watchStream re-arms on every chunk, fires StreamIdleTimeoutError after the idle threshold, and detectSuspend separates sleep from stalls", async () => {
  const chunks = [new Uint8Array([1, 2, 3])];
  const gate: { release?: () => void } = {};
  const source = new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = chunks.shift();
      if (next) controller.enqueue(next);
      else return new Promise<void>((resolve) => (gate.release = resolve));
    },
  });
  const errors: Error[] = [];
  const watched = watchStream(source, { idleMs: 20, stallStepsMs: [5], abort: (error) => errors.push(error) });
  const reader = watched.getReader();
  const first = await reader.read();
  expect(first.value?.byteLength).toBe(3);
  await new Promise((resolve) => setTimeout(resolve, 60));
  expect(errors[0]).toBeInstanceOf(StreamIdleTimeoutError);
  expect((errors[0] as StreamIdleTimeoutError).bytesReceived).toBe(3);
  gate.release?.();
  const clock: Clock = { now: () => 10_000, monotonicNow: () => 1_000, setTimeout: () => () => {} };
  expect(detectSuspend(clock, { armedAtMonotonic: 900, armedAtWall: 500, idleMs: 300 }).suspended).toBe(true);
  expect(detectSuspend(clock, { armedAtMonotonic: 700, armedAtWall: 9_700, idleMs: 300 }).suspended).toBe(false);
  expect(streamIdleTimeoutMs(keys)).toBe(300_000);
  expect(streamIdleTimeoutMs(readSectorKeys({ DANACO_CODE_CLI_SDK_STREAM_IDLE_TIMEOUT_SECONDS: "45" }))).toBe(45_000);
  expect(streamIdleTimeoutMs(readSectorKeys({ DANACO_CODE_CLI_SDK_STREAM_IDLE_TIMEOUT_SECONDS: "99999" }))).toBe(1_800_000);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
