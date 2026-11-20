// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy rozstrzygania konfiguracji oraz odczytu grup zmiennych środowiska DANACO_*.

import { expect, test } from "bun:test";
import {
  API_GATEWAY,
  CACHE,
  defineGroup,
  envOptional,
  groupNames,
  isGroupEnabled,
  readGroup,
  readHead,
  resolveConfig,
} from "../../src/config/index.ts";

test("resolveConfig returns defaults for an empty environment", () => {
  const config = resolveConfig({});
  expect(config.apiVersion).toBe("2023-06-01");
  expect(config.gateway.url).toBe("http://127.0.0.1:18480");
  expect(config.retry.maxRetries).toBe(2);
  expect(config.retry.streamRetries).toBe(0);
  expect(config.retry.backoffCapSeconds).toBe(8);
  expect(config.cache.maxBreakpoints).toBe(4);
  expect(config.cache.segments).toEqual(["T0", "T1", "T2"]);
  expect(config.redactLogs).toBe(true);
});

test("resolveConfig applies short group variables", () => {
  const config = resolveConfig({
    DANACO_API_GATEWAY_PORT: "19000",
    DANACO_SDK_MAX_RETRIES: "5",
    DANACO_CACHE_SEGMENTS: "T0, T1",
    DANACO_AUTH_REDACT_LOGS: "off",
  });
  expect(config.gateway.port).toBe(19000);
  expect(config.gateway.url).toBe("http://127.0.0.1:19000");
  expect(config.retry.maxRetries).toBe(5);
  expect(config.cache.segments).toEqual(["T0", "T1"]);
  expect(config.redactLogs).toBe(false);
});

test("a configured gateway URL is the remote base and overrides the local address and port", () => {
  const explicit = resolveConfig({ DANACO_API_GATEWAY_URL: "https://gw.danaco.test:8443/base", DANACO_API_GATEWAY_PORT: "19000" });
  expect(explicit.gateway.url).toBe("https://gw.danaco.test:8443/base");
  const bareHost = resolveConfig({ DANACO_API_GATEWAY_URL: "gw.danaco.test" });
  expect(bareHost.gateway.url).toBe("https://gw.danaco.test");
  const httpScheme = resolveConfig({ DANACO_API_GATEWAY_URL: "gw.danaco.test", DANACO_API_GATEWAY_SCHEME: "http" });
  expect(httpScheme.gateway.url).toBe("http://gw.danaco.test");
});

test("an empty or malformed gateway URL fails with a clear configuration error, not a silent undefined", () => {
  expect(() => resolveConfig({ DANACO_API_GATEWAY_URL: "   " })).toThrow("DANACO_API_GATEWAY_URL is set but has no value.");
  expect(() => resolveConfig({ DANACO_API_GATEWAY_URL: "http://" })).toThrow("DANACO_API_GATEWAY_URL is not a valid gateway URL.");
});

test("group: head variable has the full name, members have short names", () => {
  expect(API_GATEWAY.head).toBe("DANACO_CODE_CLI_API_GATEWAY");
  expect(groupNames(API_GATEWAY)).toEqual([
    "DANACO_CODE_CLI_API_GATEWAY",
    "DANACO_API_GATEWAY_ADDRESS",
    "DANACO_API_GATEWAY_PORT",
    "DANACO_API_GATEWAY_URL",
    "DANACO_API_GATEWAY_SCHEME",
  ]);
  expect(groupNames(CACHE)[0]).toBe("DANACO_CODE_CLI_CACHE");
});

test("group: every member kind and invalid values", () => {
  const group = defineGroup("TEST", {
    FLAG: { kind: "boolean", fallback: false },
    COUNT: { kind: "number", fallback: 3 },
    NAME: { kind: "optional" },
  });
  expect(readGroup(group, {})).toEqual({ FLAG: false, COUNT: 3, NAME: undefined });
  const values = readGroup(group, { DANACO_TEST_FLAG: "Yes", DANACO_TEST_COUNT: "abc", DANACO_TEST_NAME: "x" });
  expect(values).toEqual({ FLAG: true, COUNT: 3, NAME: "x" });
  expect(readGroup(group, { DANACO_TEST_FLAG: "maybe" }).FLAG).toBe(false);
  expect(envOptional({ A: "" }, "A")).toBeUndefined();
  expect(readGroup(group).COUNT).toBe(3);
});

test("group: a numeric value made of whitespace only is treated as missing and gives the default", () => {
  const group = defineGroup("TEST", { COUNT: { kind: "number", fallback: 3 } });
  expect(readGroup(group, { DANACO_TEST_COUNT: " " }).COUNT).toBe(3);
  expect(readGroup(group, { DANACO_TEST_COUNT: "\t \n" }).COUNT).toBe(3);
  expect(readGroup(group, { DANACO_TEST_COUNT: "0" }).COUNT).toBe(0);
  expect(readGroup(group, { DANACO_TEST_COUNT: " 7 " }).COUNT).toBe(7);
  expect(resolveConfig({ DANACO_API_GATEWAY_PORT: " " }).gateway.port).toBe(18480);
});

test("the head variable of a group is readable and switches the whole group on or off", () => {
  expect(readHead(CACHE, {})).toBeUndefined();
  expect(readHead(CACHE, { DANACO_CODE_CLI_CACHE: "off" })).toBe("off");
  expect(isGroupEnabled(CACHE, {})).toBe(true);
  expect(isGroupEnabled(CACHE, {}, false)).toBe(false);
  expect(isGroupEnabled(CACHE, { DANACO_CODE_CLI_CACHE: "off" })).toBe(false);
  expect(isGroupEnabled(CACHE, { DANACO_CODE_CLI_CACHE: "ON" }, false)).toBe(true);
  expect(isGroupEnabled(CACHE, { DANACO_CODE_CLI_CACHE: "whatever" })).toBe(true);
});
