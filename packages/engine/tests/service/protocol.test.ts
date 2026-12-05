// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/service/protocol.test.ts
// Responsibility:   Testy stałych protokołu trybu usługi i grupy konfiguracji: dozwolone wartości oraz wartości domyślne progów zgodne z pierwowzorem.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { PERMISSION_MODES, RESULT_SUBTYPES, TERMINAL_REASONS } from "@danaco-code-cli/engine/service/protocol.ts";
import { readServiceConfig } from "@danaco-code-cli/engine/service/keys.ts";

test("the permission modes and result subtypes match the original protocol", () => {
  expect(PERMISSION_MODES).toEqual([
    "default",
    "acceptEdits",
    "bypassPermissions",
    "plan",
    "dontAsk",
    "auto",
  ]);
  expect(RESULT_SUBTYPES).toEqual([
    "success",
    "error_during_execution",
    "error_max_turns",
    "error_max_budget_usd",
    "error_max_structured_output_retries",
  ]);
});

test("the terminal reasons list has nineteen distinct entries", () => {
  expect(TERMINAL_REASONS.length).toBe(19);
  expect(new Set(TERMINAL_REASONS).size).toBe(19);
});

test("the service configuration defaults match the original thresholds", () => {
  const config = readServiceConfig({});
  expect(config.PROTOCOL_VERSION).toBe("1");
  expect(config.MAX_LINE_CHARS).toBe(268435456);
  expect(config.READ_BURST_LINES).toBe(64);
  expect(config.READ_BURST_CHARS).toBe(1048576);
  expect(config.KEEP_ALIVE_MS).toBe(0);
});

test("a group variable overrides the protocol version", () => {
  const config = readServiceConfig({ DANACO_CODE_CLI_SERVICE_PROTOCOL_VERSION: "2" });
  expect(config.PROTOCOL_VERSION).toBe("2");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
