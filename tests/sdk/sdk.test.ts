// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { expect, test } from "bun:test";
import { readSectorKeys, upstreamModel } from "../../src/sdk/keys.ts";
import { buildHeaders, headerNames, headersToObject } from "../../src/sdk/headers.ts";
import { serializeBody } from "../../src/sdk/wire.ts";
import type { MessageCreateParams } from "../../src/sdk/types.ts";

test("readSectorKeys returns documented defaults for an empty environment, honours the short variable names, and exposes both authentication paths", () => {
  const defaults = readSectorKeys({});
  expect(defaults.apiVersion).toBe("2023-06-01");
  expect(defaults.gatewayUrl).toBe("http://127.0.0.1:18480");
  expect(defaults.maxRetries).toBe(2);
  expect(defaults.streamRetries).toBe(0);
  expect(defaults.requestTimeoutSeconds).toBe(600);
  expect(defaults.requestAgent).toBe("Danaco Code/1.1.0");
  expect(defaults.modelAliasClientPrefix).toBe("danaco-");
  expect(defaults.apiKey).toBeUndefined();
  expect(defaults.token).toBeUndefined();
  expect(defaults.oauthTimeoutSeconds).toBe(30);
  expect(defaults.refreshMarginSeconds).toBe(300);
  const custom = readSectorKeys({
    DANACO_SDK_API_BETAS: "context-1m, effort",
    DANACO_API_GATEWAY_PORT: "19000",
    DANACO_REQUEST_AGENT: "UA/2",
    DANACO_AUTH_API_KEY: "k",
    DANACO_AUTH_API_URL: "https://example.test",
    DANACO_OAUTH_SCOPES: "a,b",
  });
  expect(custom.apiBetas).toEqual(["context-1m", "effort"]);
  expect(custom.gatewayUrl).toBe("http://127.0.0.1:19000");
  expect(custom.requestAgent).toBe("UA/2");
  expect(custom.apiKey).toBe("k");
  expect(custom.apiUrl).toBe("https://example.test");
  expect(custom.oauthScopes).toEqual(["a", "b"]);
  expect(upstreamModel("danaco-opus-4-8", defaults)).toBe("claude-opus-4-8");
  expect(upstreamModel("other-x", defaults)).toBe("other-x");
});

test("buildHeaders emits the token path as an authorization bearer header or the key path as x-api-key, always in a fixed order", () => {
  const token = buildHeaders({ auth: { kind: "token", token: "T" }, apiVersion: "2023-06-01", userAgent: "Danaco Code/1.1.0" });
  expect(headerNames(token)).toEqual(["accept", "content-type", "authorization", "anthropic-version", "user-agent"]);
  expect(headersToObject(token).authorization).toBe("Bearer T");
  const apiKey = buildHeaders({ auth: { kind: "apiKey", apiKey: "K" }, apiVersion: "2023-06-01", userAgent: "UA" });
  expect(headerNames(apiKey)).toEqual(["accept", "content-type", "x-api-key", "anthropic-version", "user-agent"]);
  expect(headersToObject(apiKey)["x-api-key"]).toBe("K");
  expect(headersToObject(apiKey).authorization).toBeUndefined();
  const full = buildHeaders({
    auth: { kind: "token", token: "T" },
    apiVersion: "2023-06-01",
    betas: ["context-1m", "", "effort"],
    userAgent: "UA",
    parentSession: "p",
    requestId: "r",
  });
  expect(headersToObject(full)["anthropic-beta"]).toBe("context-1m,effort");
  expect(headerNames(full).slice(-2)).toEqual(["x-danaco-parent-session", "x-danaco-request-id"]);
});

test("serializeBody produces byte-identical output for equal parameters regardless of object key order and never emits betas in the body", () => {
  const a: MessageCreateParams = {
    messages: [{ content: [{ text: "hi", type: "text", cache_control: { ttl: "1h", type: "ephemeral" } }], role: "user" }],
    max_tokens: 8,
    model: "danaco-haiku-4-5",
    betas: ["x"],
    system: "s",
  };
  const b: MessageCreateParams = {
    model: "danaco-haiku-4-5",
    system: "s",
    max_tokens: 8,
    messages: [{ role: "user", content: [{ type: "text", cache_control: { type: "ephemeral", ttl: "1h" }, text: "hi" }] }],
    betas: ["x"],
  };
  const bytes = serializeBody(a);
  expect(bytes).toBe(serializeBody(b));
  expect(bytes).toBe(
    '{"model":"danaco-haiku-4-5","max_tokens":8,"messages":[{"role":"user","content":[{"type":"text","text":"hi","cache_control":{"type":"ephemeral","ttl":"1h"}}]}],"system":"s"}',
  );
  expect(bytes.includes("betas")).toBe(false);
});
