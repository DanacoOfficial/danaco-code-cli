// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/sdk/tests/wire-model.test.ts
// Responsibility:   Testy nazwy modelu na drucie oraz adresu bazowego transportu: alias klienta przez bramę, przedrostek dostawcy przy połączeniu wprost, wybór adresu bazowego, błąd braku adresu i odrębny tor poświadczenia użytkownika Danaco.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { createClient } from "@danaco-code-cli/sdk/client.ts";
import { resolveWireModel, wireModel } from "@danaco-code-cli/sdk/gateway.ts";
import { pathKindForAuthKind, resolveWireContract } from "@danaco-code-cli/sdk/auth-contract.ts";
import { buildHeaders, headersToObject } from "@danaco-code-cli/sdk/headers.ts";
import { clientModel, readSectorKeys } from "@danaco-code-cli/sdk/keys.ts";
import { MessageStream } from "@danaco-code-cli/sdk/message-accumulator.ts";
import type { StreamEvent } from "@danaco-code-cli/sdk/stream-events.ts";
import { Transport } from "@danaco-code-cli/sdk/transport.ts";
import type { AuthSource } from "@danaco-code-cli/sdk/transport.ts";

const MESSAGE = {
  id: "msg_1",
  type: "message",
  role: "assistant",
  model: "claude-haiku-4-5",
  content: [{ type: "text", text: "ok" }],
  stop_reason: "end_turn",
  stop_sequence: null,
  usage: { input_tokens: 1, output_tokens: 1 },
};

const keys = readSectorKeys({});

function userAuth(): AuthSource {
  return { usesTokenCache: false, path: async () => ({ kind: "danacoUser" as const, token: "U" }), invalidate() {} };
}

/** Funkcja dotyczy: funkcja sieciowa zapisująca treść i nagłówki żądań. */
function capture(): { calls: Array<{ url: string; body: { model: string; system?: unknown }; headers: Headers }>; fetch: (url: string, init: RequestInit) => Promise<Response> } {
  const calls: Array<{ url: string; body: { model: string; system?: unknown }; headers: Headers }> = [];
  return {
    calls,
    fetch: async (url, init) => {
      calls.push({ url, body: JSON.parse(String(init.body)), headers: new Headers(init.headers) });
      return new Response(JSON.stringify(MESSAGE), { status: 200, headers: { "content-type": "application/json" } });
    },
  };
}

test("resolveWireModel keeps the client alias through the gateway and maps the provider prefix on a direct connection", () => {
  expect(wireModel("danaco-haiku-4-5")).toBe("danaco-haiku-4-5");
  expect(resolveWireModel("danaco-haiku-4-5", keys, true)).toBe("danaco-haiku-4-5");
  expect(resolveWireModel("danaco-haiku-4-5", keys, false)).toBe("claude-haiku-4-5");
  expect(resolveWireModel("other-model", keys, false)).toBe("other-model");
});

test("the model on the wire is the alias through the gateway and the provider name on a direct connection", async () => {
  const through = capture();
  const viaGateway = await createClient({ keys, auth: { kind: "accounts", source: userAuth(), url: "https://gw.example.test" }, fetch: through.fetch });
  await viaGateway.messages.create({ model: "danaco-haiku-4-5", max_tokens: 8, messages: [{ role: "user", content: "x" }] });
  expect(through.calls[0]?.body.model).toBe("danaco-haiku-4-5");

  const direct = capture();
  const client = await createClient({ keys, auth: { kind: "accounts", source: userAuth(), url: "https://api.example.test" }, viaGateway: false, fetch: direct.fetch });
  await client.messages.create({ model: "danaco-haiku-4-5", max_tokens: 8, messages: [{ role: "user", content: "x" }] });
  expect(direct.calls[0]?.body.model).toBe("claude-haiku-4-5");
  await client.messages.countTokens({ model: "danaco-haiku-4-5", messages: [{ role: "user", content: "x" }] });
  expect(direct.calls[1]?.body.model).toBe("claude-haiku-4-5");
});

test("clientModel maps the provider prefix to the client alias and keeps other names", () => {
  expect(clientModel("claude-opus-4-8")).toBe("danaco-opus-4-8");
  expect(clientModel("danaco-opus-4-8")).toBe("danaco-opus-4-8");
  expect(clientModel("other-model")).toBe("other-model");
});

test("a response with the provider name reaches the caller with the client alias only", async () => {
  const direct = capture();
  const client = await createClient({ keys, auth: { kind: "accounts", source: userAuth(), url: "https://api.example.test" }, viaGateway: false, fetch: direct.fetch });
  const message = await client.messages.create({ model: "danaco-haiku-4-5", max_tokens: 8, messages: [{ role: "user", content: "x" }] });
  expect(message.model).toBe("danaco-haiku-4-5");
  expect(message.model_upstream).toBe("claude-haiku-4-5");
});

test("the streamed start event and the final message carry the client alias", () => {
  const stream = new MessageStream((model) => model);
  const seen: string[] = [];
  stream.on("streamEvent", (event) => {
    if (event.type === "message_start") seen.push(event.message.model);
  });
  const events = [
    { type: "message_start", message: { ...MESSAGE, content: [] } },
    { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 1 } },
    { type: "message_stop" },
  ] as unknown as StreamEvent[];
  for (const event of events) stream.push(event);
  expect(seen).toEqual(["danaco-haiku-4-5"]);
  expect(stream.receivedMessages.at(-1)?.model).toBe("danaco-haiku-4-5");
});

test("the transport takes the base from the explicit address and goes through the gateway by default", () => {
  const source = userAuth();
  expect(new Transport({ keys, auth: source, baseUrl: "https://explicit.example.test" }).baseUrl).toBe("https://explicit.example.test");
  expect(new Transport({ baseUrl: "https://api.danaco.test", keys, auth: source }).viaGateway).toBe(true);
  expect(new Transport({ baseUrl: "https://api.danaco.test", keys, auth: source, viaGateway: false }).viaGateway).toBe(false);
});

test("the Danaco user credential has its own gateway path: bearer only, no provider beta and no identity block", async () => {
  expect(pathKindForAuthKind("danacoUser")).toBe("gateway");
  expect(resolveWireContract({ pathKind: "gateway", apiVersion: "2023-06-01", configuredBetas: [], subscriptionBetas: ["oauth-2025-04-20"] })).toEqual({
    apiVersion: "2023-06-01",
    requiredBetas: [],
    identityRequired: false,
  });
  const headers = headersToObject(
    buildHeaders({ auth: { kind: "danacoUser", token: "U" }, apiVersion: "2023-06-01", userAgent: "ua", retryCount: 0, platform: [] }),
  );
  expect(headers["authorization"]).toBe("Bearer U");
  expect(headers["x-api-key"]).toBeUndefined();

  const seen = capture();
  const client = await createClient({ keys, auth: { kind: "accounts", source: userAuth(), url: "https://gw.example.test" }, fetch: seen.fetch });
  expect(client.pathKind).toBe("gateway");
  await client.messages.create({ model: "danaco-haiku-4-5", max_tokens: 8, messages: [{ role: "user", content: "x" }] });
  const call = seen.calls[0];
  expect(call?.headers.get("authorization")).toBe("Bearer U");
  expect(call?.headers.get("x-api-key")).toBeNull();
  expect(call?.headers.get("anthropic-beta") ?? "").not.toContain("oauth");
  expect(call?.body.system).toBeUndefined();
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
