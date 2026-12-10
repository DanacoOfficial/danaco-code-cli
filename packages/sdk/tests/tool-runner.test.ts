// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/sdk/tests/tool-runner.test.ts
// Responsibility:   Testy pętli narzędzi: wykonanie wywołań, wyniki z błędem, limit iteracji, definicje bez funkcji `run` na drucie i przerwanie sygnałem.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { createClient } from "@danaco-code-cli/sdk/client.ts";
import { readSectorKeys } from "@danaco-code-cli/sdk/keys.ts";
import type { AuthSource } from "@danaco-code-cli/sdk/transport.ts";
import { defineTool, toolRunner } from "@danaco-code-cli/sdk/tool-runner.ts";
import type { MessageCreator } from "@danaco-code-cli/sdk/tool-runner.ts";
import type { ContentBlock, Message, MessageCreateParams, StopReason } from "@danaco-code-cli/sdk/types.ts";

function reply(content: ContentBlock[], stop: StopReason): Message {
  return {
    id: "msg",
    type: "message",
    role: "assistant",
    model: "danaco-sonnet-4-5",
    model_upstream: "",
    content,
    stop_reason: stop,
    stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 1 } as Message["usage"],
  };
}

function scripted(replies: Message[]): MessageCreator & { requests: MessageCreateParams[] } {
  const requests: MessageCreateParams[] = [];
  return {
    requests,
    async create(params) {
      requests.push(structuredClone(params));
      const next = replies.shift();
      if (next === undefined) throw new Error("no scripted reply");
      return next;
    },
  };
}

const weather = defineTool<{ city: string }>({
  name: "get_weather",
  description: "Weather for a city",
  input_schema: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },
  run: (input) => `sunny in ${input.city}`,
});

test("the runner executes tool calls and stops at a reply without calls", async () => {
  const creator = scripted([
    reply([{ type: "tool_use", id: "t1", name: "get_weather", input: { city: "Paris" } }], "tool_use"),
    reply([{ type: "text", text: "It is sunny." }], "end_turn"),
  ]);
  const runner = toolRunner(creator, { model: "danaco-sonnet-4-5", max_tokens: 100, messages: [{ role: "user", content: "Weather?" }], tools: [weather] });
  const final = await runner.runToCompletion();
  expect(final.content).toEqual([{ type: "text", text: "It is sunny." }]);
  expect(runner.iterations).toBe(2);
  expect(creator.requests[0]?.tools).toEqual([{ name: "get_weather", description: "Weather for a city", input_schema: weather.input_schema }]);
  expect(creator.requests[1]?.messages.at(-1)).toEqual({ role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "sunny in Paris" }] });
});

test("failing, unknown and incomplete calls become error results for the model", async () => {
  const broken = defineTool({ name: "broken", input_schema: { type: "object" }, run: () => { throw new Error("disk full"); } });
  const creator = scripted([
    reply(
      [
        { type: "tool_use", id: "a", name: "broken", input: {} },
        { type: "tool_use", id: "b", name: "absent", input: {} },
        { type: "tool_use", id: "c", name: "get_weather", input: {} },
      ],
      "tool_use",
    ),
    reply([{ type: "text", text: "done" }], "end_turn"),
  ]);
  await toolRunner(creator, { model: "m", max_tokens: 10, messages: [{ role: "user", content: "go" }], tools: [broken, weather] }).runToCompletion();
  expect(creator.requests[1]?.messages.at(-1)?.content).toEqual([
    { type: "tool_result", tool_use_id: "a", content: "disk full", is_error: true },
    { type: "tool_result", tool_use_id: "b", content: "No runner for tool absent.", is_error: true },
    { type: "tool_result", tool_use_id: "c", content: "Missing required input: city.", is_error: true },
  ]);
});

test("the iteration limit ends the loop and iteration yields every reply", async () => {
  const call = reply([{ type: "tool_use", id: "t", name: "get_weather", input: { city: "Oslo" } }], "tool_use");
  const creator = scripted([call, call, call]);
  const runner = toolRunner(creator, { model: "m", max_tokens: 10, messages: [{ role: "user", content: "loop" }], tools: [weather], max_iterations: 2 });
  const seen: Message[] = [];
  for await (const message of runner) seen.push(message);
  expect(seen).toHaveLength(2);
  expect(creator.requests).toHaveLength(2);
  expect(creator.requests[0]).not.toHaveProperty("max_iterations");
});

test("tools without a run function are sent as definitions only", async () => {
  const creator = scripted([reply([{ type: "text", text: "ok" }], "end_turn")]);
  await toolRunner(creator, { model: "m", max_tokens: 10, messages: [{ role: "user", content: "hi" }], tools: [{ name: "server_tool", input_schema: { type: "object" } }] }).runToCompletion();
  expect(creator.requests[0]?.tools).toEqual([{ name: "server_tool", input_schema: { type: "object" } }]);
});

function userAuth(): AuthSource {
  return { usesTokenCache: false, path: async () => ({ kind: "danacoUser" as const, token: "U" }), invalidate() {} };
}

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

test("the client exposes the runner over the messages resource", async () => {
  const bodies: Array<{ messages: unknown[] }> = [];
  const replies = [
    { ...reply([{ type: "tool_use", id: "t1", name: "get_weather", input: { city: "Rome" } }], "tool_use"), model: "claude-haiku-4-5" },
    { ...reply([{ type: "text", text: "warm" }], "end_turn"), model: "claude-haiku-4-5" },
  ];
  const fetch = async (_url: string, init: RequestInit): Promise<Response> => {
    bodies.push(JSON.parse(String(init.body)));
    return json(replies.shift());
  };
  const client = await createClient({ keys: readSectorKeys({}), auth: { kind: "accounts", source: userAuth(), url: "https://gw.example.test" }, fetch });
  const final = await client.messages.toolRunner({ model: "danaco-haiku-4-5", max_tokens: 50, messages: [{ role: "user", content: "Rome?" }], tools: [weather] }).runToCompletion();
  expect(final.content).toEqual([{ type: "text", text: "warm" }]);
  expect(bodies).toHaveLength(2);
  expect(bodies[1]?.messages).toHaveLength(3);
});

test("a token count response without a number is an error", async () => {
  const client = await createClient({ keys: readSectorKeys({}), auth: { kind: "accounts", source: userAuth(), url: "https://gw.example.test" }, fetch: async () => json({}) });
  await expect(client.messages.countTokens({ model: "danaco-haiku-4-5", messages: [{ role: "user", content: "x" }] })).rejects.toThrow("input_tokens");
});

test("an aborted signal stops the loop before the next request", async () => {
  const controller = new AbortController();
  controller.abort();
  const creator = scripted([reply([{ type: "text", text: "never" }], "end_turn")]);
  const runner = toolRunner(creator, { model: "m", max_tokens: 10, messages: [{ role: "user", content: "hi" }], tools: [] }, { signal: controller.signal });
  await expect(runner.runToCompletion()).rejects.toThrow();
  expect(creator.requests).toHaveLength(0);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
