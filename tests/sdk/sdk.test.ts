// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { expect, test } from "bun:test";
import { readSectorKeys, upstreamModel } from "../../src/sdk/keys.ts";
import { buildHeaders, headerNames, headersToObject, normalizeArch, normalizeOs, platformHeaders } from "../../src/sdk/headers.ts";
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

test("buildHeaders emits the base layer in the prototype order with the retry count, an optional timeout, platform headers and the chosen auth path", () => {
  const platform = platformHeaders({ platform: "linux", arch: "x64", version: "v24.0.0" }, "1.1.0");
  const token = buildHeaders({ auth: { kind: "token", token: "T" }, apiVersion: "2023-06-01", userAgent: "Danaco Code/1.1.0", retryCount: 0, platform });
  expect(headerNames(token)).toEqual([
    "accept",
    "user-agent",
    "x-danaco-sdk-retry-count",
    "x-danaco-sdk-lang",
    "x-danaco-sdk-package-version",
    "x-danaco-sdk-os",
    "x-danaco-sdk-arch",
    "x-danaco-sdk-runtime",
    "x-danaco-sdk-runtime-version",
    "anthropic-version",
    "authorization",
  ]);
  const values = headersToObject(token);
  expect(values.authorization).toBe("Bearer T");
  expect(values["x-danaco-sdk-retry-count"]).toBe("0");
  expect(values["x-danaco-sdk-os"]).toBe("Linux");
  expect(values["x-danaco-sdk-arch"]).toBe("x64");
  expect(values["x-danaco-sdk-runtime"]).toBe("node");
  const keyed = buildHeaders({ auth: { kind: "apiKey", apiKey: "K" }, apiVersion: "2023-06-01", userAgent: "UA", retryCount: 2, timeoutMs: 600999, platform });
  const keyedValues = headersToObject(keyed);
  expect(headerNames(keyed)[3]).toBe("x-danaco-sdk-timeout");
  expect(keyedValues["x-danaco-sdk-timeout"]).toBe("600");
  expect(keyedValues["x-danaco-sdk-retry-count"]).toBe("2");
  expect(keyedValues["x-api-key"]).toBe("K");
  expect(keyedValues.authorization).toBeUndefined();
  expect(headerNames(buildHeaders({ auth: { kind: "token", token: "T" }, apiVersion: "v", userAgent: "UA", retryCount: 0, timeoutMs: 0, platform })).includes("x-danaco-sdk-timeout")).toBe(false);
  expect(normalizeOs("darwin")).toBe("MacOS");
  expect(normalizeOs("win32")).toBe("Windows");
  expect(normalizeOs("sunos")).toBe("Other:sunos");
  expect(normalizeOs("")).toBe("Unknown");
  expect(normalizeArch("aarch64")).toBe("arm64");
  expect(normalizeArch("riscv64")).toBe("other:riscv64");
  expect(normalizeArch("")).toBe("unknown");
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
    '{"model":"danaco-haiku-4-5","max_tokens":8,"system":"s","messages":[{"role":"user","content":[{"type":"text","text":"hi","cache_control":{"type":"ephemeral","ttl":"1h"}}]}]}',
  );
  expect(bytes.includes("betas")).toBe(false);
});
