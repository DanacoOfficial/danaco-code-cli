// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/core/keys.test.ts
// Responsibility:   Testy konfiguracji rdzenia: grupy zmiennych DANACO_*, wartości domyślne i nadpisania ze środowiska.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { groupNames } from "@danaco-code-cli/config/index.ts";
import { CORE_GROUPS, COST, EVENTBUS, resolveCoreConfig } from "@danaco-code-cli/engine/core/keys.ts";

test("each group exposes a head variable and short member names", () => {
  expect(COST.head).toBe("DANACO_CODE_CLI_COST");
  expect(groupNames(COST)).toEqual(["DANACO_CODE_CLI_COST", "DANACO_CODE_CLI_COST_BUDGET_USD", "DANACO_CODE_CLI_COST_WARN_RATIO"]);
  expect(groupNames(EVENTBUS)).toContain("DANACO_CODE_CLI_EVENTBUS_QUEUE_MAX");
  expect(CORE_GROUPS.length).toBe(10);
});

test("an empty environment resolves to the documented defaults", () => {
  const config = resolveCoreConfig({});
  expect(config.journalBackend).toBe("jsonl");
  expect(config.backpressure).toBe("drop-oldest");
  expect(config.queueMax).toBe(10000);
  expect(config.clockMode).toBe("wall");
  expect(config.costBudgetUsd).toBe(0);
  expect(config.contentHash).toBe("sha256");
  expect(config.contextPinMax).toBe(64);
  expect(config.snapshotIncremental).toBe(true);
});

test("environment overrides are applied and invalid enumerations fall back to defaults", () => {
  const config = resolveCoreConfig({
    DANACO_CODE_CLI_COST_BUDGET_USD: "2.5",
    DANACO_CODE_CLI_EVENTBUS_QUEUE_MAX: "50",
    DANACO_CODE_CLI_EVENTBUS_BACKPRESSURE: "nope",
    DANACO_CODE_CLI_CLOCK_MODE: "virtual",
    DANACO_CODE_CLI_SNAPSHOT_INCREMENTAL: "off",
  });
  expect(config.costBudgetUsd).toBe(2.5);
  expect(config.queueMax).toBe(50);
  expect(config.backpressure).toBe("drop-oldest");
  expect(config.clockMode).toBe("virtual");
  expect(config.snapshotIncremental).toBe(false);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
