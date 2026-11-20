// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy zdalnego adresu bramy: adres API i adresy OAuth wywodzą się ze skonfigurowanego URL bramy,
// a brak adresu bazowego kończy się czytelnym błędem zamiast cichego undefined.

import { expect, test } from "bun:test";
import { readSectorKeys } from "../../src/sdk/keys.ts";
import { baseUrlFor } from "../../src/sdk/gateway.ts";
import { resolveOAuthEndpoints } from "../../src/auth/endpoints.ts";
import { resolveAuth } from "../../src/auth/sources.ts";

test("a configured remote gateway URL becomes the API base, the OAuth base, and the auth URL", () => {
  const env = { DANACO_API_GATEWAY_URL: "https://gw.danaco.test" };
  const keys = readSectorKeys(env);
  expect(keys.gatewayUrl).toBe("https://gw.danaco.test");
  expect(baseUrlFor(keys)).toBe("https://gw.danaco.test");
  const endpoints = resolveOAuthEndpoints(keys);
  expect(endpoints.tokenUrl).toBe("https://gw.danaco.test/v1/oauth/token");
  expect(endpoints.authorizeUrl).toBe("https://gw.danaco.test/oauth/authorize");
  const auth = resolveAuth(readSectorKeys({ ...env, DANACO_AUTH_TOKEN: "T" }));
  expect(auth?.url).toBe("https://gw.danaco.test");
});

test("an explicit API URL still wins over the gateway base for the request path", () => {
  const keys = readSectorKeys({ DANACO_API_GATEWAY_URL: "https://gw.danaco.test", DANACO_AUTH_API_URL: "https://api.danaco.test" });
  expect(baseUrlFor(keys)).toBe("https://api.danaco.test");
});

test("baseUrlFor rejects keys without any gateway or API base", () => {
  const keys = { ...readSectorKeys({}), apiUrl: undefined, gatewayUrl: "" };
  expect(() => baseUrlFor(keys)).toThrow("No gateway base URL");
});
