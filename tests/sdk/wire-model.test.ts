// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy nazwy modelu na drucie oraz adresu bazowego transportu: alias klienta przez bramę, przedrostek
// dostawcy przy połączeniu wprost, wybór adresu bazowego, błąd braku adresu i odrębny tor
// poświadczenia użytkownika Danaco.

import { expect, test } from "bun:test";
import { createClient } from "../../src/sdk/client.ts";
import { resolveWireModel, wireModel } from "../../src/sdk/gateway.ts";
import { pathKindForAuthKind, resolveWireContract } from "../../src/sdk/auth-contract.ts";
import { buildHeaders, headersToObject } from "../../src/sdk/headers.ts";
import { readSectorKeys } from "../../src/sdk/keys.ts";
import { Transport } from "../../src/sdk/transport.ts";
import type { AuthSource } from "../../src/sdk/transport.ts";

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

/** Funkcja sieciowa zapisująca treść i nagłówki żądań. */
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
  const custom = readSectorKeys({ DANACO_API_GATEWAY_MODEL_ALIAS_CLIENT_PREFIX: "acme-", DANACO_API_GATEWAY_MODEL_ALIAS_UPSTREAM_PREFIX: "up-" });
  expect(resolveWireModel("acme-fast", custom, false)).toBe("up-fast");
  expect(resolveWireModel("acme-fast", custom, true)).toBe("acme-fast");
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

test("the transport takes the base from the explicit address, then the API address, then the gateway address", () => {
  const source = userAuth();
  const gatewayOnly = readSectorKeys({ DANACO_API_GATEWAY_URL: "https://gw.example.test" });
  expect(new Transport({ keys: gatewayOnly, auth: source }).baseUrl).toBe("https://gw.example.test");
  const both = readSectorKeys({ DANACO_API_GATEWAY_URL: "https://gw.example.test", DANACO_AUTH_API_URL: "https://api.example.test" });
  expect(new Transport({ keys: both, auth: source }).baseUrl).toBe("https://api.example.test");
  expect(new Transport({ keys: both, auth: source, baseUrl: "https://explicit.example.test" }).baseUrl).toBe("https://explicit.example.test");
  expect(new Transport({ keys: both, auth: source }).viaGateway).toBe(true);
  expect(new Transport({ keys: both, auth: source, viaGateway: false }).viaGateway).toBe(false);
});

test("the client takes the base from the credential address, then the API address, then the gateway address", async () => {
  const withApi = readSectorKeys({ DANACO_API_GATEWAY_URL: "https://gw.example.test", DANACO_AUTH_API_URL: "https://api.example.test" });
  const fromApi = await createClient({ keys: withApi, auth: { kind: "accounts", source: userAuth(), url: "" } });
  expect(fromApi.baseUrl).toBe("https://api.example.test");
  const fromGateway = await createClient({ keys: readSectorKeys({ DANACO_API_GATEWAY_URL: "https://gw.example.test" }), auth: { kind: "accounts", source: userAuth(), url: "" } });
  expect(fromGateway.baseUrl).toBe("https://gw.example.test");
  const fromCredential = await createClient({ keys: withApi, auth: { kind: "accounts", source: userAuth(), url: "https://credential.example.test" } });
  expect(fromCredential.baseUrl).toBe("https://credential.example.test");
  const missing = { ...keys, apiUrl: undefined, gatewayUrl: "" };
  await expect(createClient({ keys: missing, auth: { kind: "accounts", source: userAuth(), url: "" } })).rejects.toThrow("DANACO_API_GATEWAY_URL");
});

test("the transport reports a missing base address with a clear error", () => {
  const empty = { ...keys, apiUrl: undefined, gatewayUrl: "" };
  expect(() => new Transport({ keys: empty, auth: userAuth() })).toThrow("DANACO_AUTH_API_URL or DANACO_API_GATEWAY_URL");
  try {
    new Transport({ keys: empty, auth: userAuth() });
  } catch (error) {
    expect((error as { code?: string }).code).toBe("MISSING_BASE_URL");
  }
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

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
