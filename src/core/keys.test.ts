// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { expect, test } from "bun:test";
import { groupNames } from "../config/index.ts";
import { CORE_GROUPS, COST, EVENTBUS, resolveCoreConfig } from "./keys.ts";

test("grupy maja zmienna glowna i skrocone czlony", () => {
  expect(COST.head).toBe("DANACO_CODE_CLI_COST");
  expect(groupNames(COST)).toEqual(["DANACO_CODE_CLI_COST", "DANACO_COST_BUDGET_USD", "DANACO_COST_WARN_RATIO"]);
  expect(groupNames(EVENTBUS)).toContain("DANACO_EVENTBUS_QUEUE_MAX");
  expect(CORE_GROUPS.length).toBe(10);
});

test("domyslne wartosci bez srodowiska", () => {
  const config = resolveCoreConfig({});
  expect(config.journalBackend).toBe("jsonl");
  expect(config.backpressure).toBe("drop-oldest");
  expect(config.queueMax).toBe(10000);
  expect(config.clockMode).toBe("wall");
  expect(config.costBudgetUsd).toBe(0);
  expect(config.contentHash).toBe("sha256");
  expect(config.contextWindowTokens).toBe(1000000);
  expect(config.snapshotIncremental).toBe(true);
});

test("nadpisanie ze srodowiska i walidacja wyliczen", () => {
  const config = resolveCoreConfig({
    DANACO_COST_BUDGET_USD: "2.5",
    DANACO_EVENTBUS_QUEUE_MAX: "50",
    DANACO_EVENTBUS_BACKPRESSURE: "nope",
    DANACO_CLOCK_MODE: "virtual",
    DANACO_SNAPSHOT_INCREMENTAL: "off",
  });
  expect(config.costBudgetUsd).toBe(2.5);
  expect(config.queueMax).toBe(50);
  expect(config.backpressure).toBe("drop-oldest");
  expect(config.clockMode).toBe("virtual");
  expect(config.snapshotIncremental).toBe(false);
});
