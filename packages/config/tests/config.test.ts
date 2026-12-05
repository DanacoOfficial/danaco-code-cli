// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/config/tests/config.test.ts
// Responsibility:   Testy rozstrzygania konfiguracji oraz odczytu grup zmiennych środowiska DANACO_*.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import {
  CACHE,
  defineGroup,
  envOptional,
  groupNames,
  isGroupEnabled,
  readGroup,
  readHead,
  resolveConfig,
} from "@danaco-code-cli/config/index.ts";

test("resolveConfig returns defaults for an empty environment", () => {
  const config = resolveConfig({});
  expect(config.apiVersion).toBe("2023-06-01");
  expect(config.retry.maxRetries).toBe(2);
  expect(config.retry.streamRetries).toBe(0);
  expect(config.retry.backoffCapSeconds).toBe(8);
  expect(config.cache.maxBreakpoints).toBe(4);
  expect(config.cache.segments).toEqual(["T0", "T1", "T2"]);
  expect(config.redactLogs).toBe(true);
});

test("resolveConfig applies short group variables", () => {
  const config = resolveConfig({
    DANACO_CODE_CLI_SDK_MAX_RETRIES: "5",
    DANACO_CODE_CLI_CACHE_SEGMENTS: "T0, T1",
    DANACO_CODE_CLI_AUTH_REDACT_LOGS: "off",
  });
  expect(config.retry.maxRetries).toBe(5);
  expect(config.cache.segments).toEqual(["T0", "T1"]);
  expect(config.redactLogs).toBe(false);
});

test("group: head variable has the full name, members have short names", () => {
  const demo = defineGroup("DEMO", { ALPHA: { kind: "optional" }, BETA: { kind: "number", fallback: 1 } });
  expect(demo.head).toBe("DANACO_CODE_CLI_DEMO");
  expect(groupNames(demo)).toEqual(["DANACO_CODE_CLI_DEMO", "DANACO_CODE_CLI_DEMO_ALPHA", "DANACO_CODE_CLI_DEMO_BETA"]);
});

test("group: every member kind and invalid values", () => {
  const group = defineGroup("TEST", {
    FLAG: { kind: "boolean", fallback: false },
    COUNT: { kind: "number", fallback: 3 },
    NAME: { kind: "optional" },
  });
  expect(readGroup(group, {})).toEqual({ FLAG: false, COUNT: 3, NAME: undefined });
  const values = readGroup(group, { DANACO_CODE_CLI_TEST_FLAG: "Yes", DANACO_CODE_CLI_TEST_COUNT: "abc", DANACO_CODE_CLI_TEST_NAME: "x" });
  expect(values).toEqual({ FLAG: true, COUNT: 3, NAME: "x" });
  expect(readGroup(group, { DANACO_CODE_CLI_TEST_FLAG: "maybe" }).FLAG).toBe(false);
  expect(envOptional({ A: "" }, "A")).toBeUndefined();
  expect(readGroup(group).COUNT).toBe(3);
});

test("group: a numeric value made of whitespace only is treated as missing and gives the default", () => {
  const group = defineGroup("TEST", { COUNT: { kind: "number", fallback: 3 } });
  expect(readGroup(group, { DANACO_CODE_CLI_TEST_COUNT: " " }).COUNT).toBe(3);
  expect(readGroup(group, { DANACO_CODE_CLI_TEST_COUNT: "\t \n" }).COUNT).toBe(3);
  expect(readGroup(group, { DANACO_CODE_CLI_TEST_COUNT: "0" }).COUNT).toBe(0);
  expect(readGroup(group, { DANACO_CODE_CLI_TEST_COUNT: " 7 " }).COUNT).toBe(7);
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
