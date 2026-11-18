// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { expect, test } from "bun:test";
import { resolveConfig } from "./config.ts";

test("resolveConfig zwraca wartosci domyslne dla pustego srodowiska", () => {
  const config = resolveConfig({});
  expect(config.apiVersion).toBe("2023-06-01");
  expect(config.gateway.url).toBe("http://127.0.0.1:18480");
  expect(config.gateway.role).toBe("main");
  expect(config.gateway.session).toBeUndefined();
  expect(config.retry.maxRetries).toBe(2);
  expect(config.retry.backoffCapSeconds).toBe(8);
  expect(config.cache.maxBreakpoints).toBe(4);
  expect(config.cache.segments).toEqual(["T0", "T1", "T2"]);
  expect(config.redactToken).toBe(true);
});

test("resolveConfig nadpisuje wartosci ze zmiennych DANACO_*", () => {
  const config = resolveConfig({
    DANACO_GATEWAY_ROLE: "background",
    DANACO_MAX_RETRIES: "5",
    DANACO_CACHE_SEGMENTS: "T0, T1",
    DANACO_LOG_REDACT_TOKEN: "off",
  });
  expect(config.gateway.role).toBe("background");
  expect(config.retry.maxRetries).toBe(5);
  expect(config.cache.segments).toEqual(["T0", "T1"]);
  expect(config.redactToken).toBe(false);
});
