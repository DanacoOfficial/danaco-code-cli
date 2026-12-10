// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/engine/extended-plan.test.ts
// Responsibility:   Implements extended-plan.test.
// Dependencies:     none
// Author:           Danaco Official
// Version:          1.0.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import {
  EXTENDED_PLAN_TELEPORT_MARKER,
  extendedPlanPrompt,
  isExtendedPlanTeleported,
} from "../../src/engine/extended-plan.ts";

test("the prompt places the task before the reminder and names the three explorers, the critique and ExitPlanMode", () => {
  const prompt = extendedPlanPrompt("  add a billing page ");
  expect(prompt.startsWith("add a billing page\n\n<system-reminder>")).toBe(true);
  expect(prompt).toContain("One agent to understand the relevant existing code and architecture");
  expect(prompt).toContain("One agent to find all files that will need modification");
  expect(prompt).toContain("One agent to identify potential risks, edge cases, and dependencies");
  expect(prompt).toContain("spawn a critique agent");
  expect(prompt).toContain("call ExitPlanMode with your final plan");
  expect(prompt.endsWith("</system-reminder>")).toBe(true);
});

test("an empty task yields only the reminder", () => {
  expect(extendedPlanPrompt("   ").startsWith("<system-reminder>")).toBe(true);
});

test("the teleport marker is recognised in rejection feedback", () => {
  expect(isExtendedPlanTeleported("no " + EXTENDED_PLAN_TELEPORT_MARKER)).toBe(true);
  expect(isExtendedPlanTeleported("please add tests")).toBe(false);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
