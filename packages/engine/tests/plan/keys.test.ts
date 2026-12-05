// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/plan/keys.test.ts
// Responsibility:   Testy konfiguracji sektora planu: grupa PLAN i wartości domyślne.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { groupNames } from "@danaco-code-cli/config/index.ts";
import { PLAN, resolvePlanConfig } from "@danaco-code-cli/engine/plan/keys.ts";

test("the PLAN group exposes the head variable and short member names only", () => {
  const names = groupNames(PLAN);
  expect(names[0]).toBe("DANACO_CODE_CLI_PLAN");
  expect(names.slice(1).every((name) => name.startsWith("DANACO_CODE_CLI_PLAN_"))).toBe(true);
  expect(names).toContain("DANACO_CODE_CLI_PLAN_MAX_STEPS");
});

test("an empty environment resolves to the documented defaults", () => {
  const config = resolvePlanConfig({});
  expect(config.directory).toBe(".danaco/plans");
  expect(config.fileSuffix).toBe(".md");
  expect(config.maxSteps).toBe(200);
  expect(config.maxPlanBytes).toBe(32768);
  expect(config.approvalRequired).toBe(true);
  expect(config.autoExitOnApprove).toBe(true);
  expect(config.returnMode).toBe("default");
});

test("environment values override the defaults through the injected source", () => {
  const config = resolvePlanConfig({ DANACO_CODE_CLI_PLAN_MAX_STEPS: "7", DANACO_CODE_CLI_PLAN_APPROVAL_REQUIRED: "off", DANACO_CODE_CLI_PLAN_DIRECTORY: "/tmp/plans" });
  expect(config.maxSteps).toBe(7);
  expect(config.approvalRequired).toBe(false);
  expect(config.directory).toBe("/tmp/plans");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
