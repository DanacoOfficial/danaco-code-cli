// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { expect, test } from "bun:test";
import { resolveCacheKeys } from "./keys.ts";

test("domyslne wartosci bez srodowiska", () => {
  const keys = resolveCacheKeys({});
  expect(keys.maxBreakpoints).toBe(4);
  expect(keys.ttlShort).toBe("5m");
  expect(keys.ttlLong).toBe("1h");
  expect(keys.readMultiplier).toBe(0.1);
  expect(keys.write5mMultiplier).toBe(1.25);
  expect(keys.write1hMultiplier).toBe(2);
  expect(keys.policy).toBe("balanced");
  expect(keys.segments).toEqual(["T0", "T1", "T2"]);
  expect(keys.hash).toBe("sha256");
});

test("forma pelna DANACO_CODE_CLI_CACHE_* jest czytana", () => {
  const keys = resolveCacheKeys({ DANACO_CODE_CLI_CACHE_MAX_BREAKPOINTS: "3", DANACO_CODE_CLI_CACHE_POLICY: "economical" });
  expect(keys.maxBreakpoints).toBe(3);
  expect(keys.policy).toBe("economical");
});

test("forma skrocona DANACO_CACHE_* nadpisuje pelna", () => {
  const keys = resolveCacheKeys({ DANACO_CODE_CLI_CACHE_MAX_BREAKPOINTS: "3", DANACO_CACHE_MAX_BREAKPOINTS: "2", DANACO_CACHE_HASH: "blake2b256" });
  expect(keys.maxBreakpoints).toBe(2);
  expect(keys.hash).toBe("blake2b256");
});

test("niepoprawne wartosci wyliczeniowe wracaja do domyslnych", () => {
  const keys = resolveCacheKeys({ DANACO_CACHE_TTL_LONG: "2h", DANACO_CACHE_POLICY: "turbo", DANACO_CACHE_HASH: "md5" });
  expect(keys.ttlLong).toBe("1h");
  expect(keys.policy).toBe("balanced");
  expect(keys.hash).toBe("sha256");
});
