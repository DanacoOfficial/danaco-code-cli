// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { expect, test } from "bun:test";
import { groupNames } from "../config/index.ts";
import { CACHE_POLICY, resolveCacheKeys } from "./keys.ts";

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
  expect(keys.stability).toEqual({ T0: 0.95, T1: 0.8, T2: 0.4 });
  expect(keys.hash).toBe("sha256");
});

test("zmienne grupy CACHE nadpisuja domyslne", () => {
  const keys = resolveCacheKeys({ DANACO_CACHE_MAX_BREAKPOINTS: "2", DANACO_CACHE_POLICY: "economical", DANACO_CACHE_HASH: "blake2b256" });
  expect(keys.maxBreakpoints).toBe(2);
  expect(keys.policy).toBe("economical");
  expect(keys.hash).toBe("blake2b256");
});

test("niepoprawne wartosci wyliczeniowe wracaja do domyslnych", () => {
  const keys = resolveCacheKeys({ DANACO_CACHE_TTL_LONG: "2h", DANACO_CACHE_POLICY: "turbo", DANACO_CACHE_HASH: "md5" });
  expect(keys.ttlLong).toBe("1h");
  expect(keys.policy).toBe("balanced");
  expect(keys.hash).toBe("sha256");
});

test("grupa ma zmienna glowna i nazwy skrocone", () => {
  const names = groupNames(CACHE_POLICY);
  expect(names[0]).toBe("DANACO_CODE_CLI_CACHE");
  expect(names).toContain("DANACO_CACHE_READ_MULTIPLIER");
});
