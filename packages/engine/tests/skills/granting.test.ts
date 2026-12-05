// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/skills/granting.test.ts
// Responsibility:   Moduł granting.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import {
  ALLOWED_TOOLS_NOT_GRANTED_MESSAGE,
  grantMatches,
  grantsForSkill,
  isToolAllowedByGrants,
  matchArgument,
  parseToolSpecifier,
} from "@danaco-code-cli/engine/skills/granting.ts";

test("a specifier splits into a tool and an optional argument", () => {
  expect(parseToolSpecifier("Read")).toEqual({ tool: "Read" });
  expect(parseToolSpecifier("Bash(git:*)")).toEqual({ tool: "Bash", argument: "git:*" });
  expect(parseToolSpecifier("Bash()")).toEqual({ tool: "Bash" });
});

test("grants skip empty entries and carry the skill name", () => {
  const grants = grantsForSkill({ name: "coding", allowedTools: ["Read", "Bash(git:*)", "   ", "Grep"] });
  expect(grants).toHaveLength(3);
  expect(grants[0]).toEqual({ source: "skill", skill: "coding", raw: "Read", tool: "Read" });
  expect(grants[1]).toEqual({ source: "skill", skill: "coding", raw: "Bash(git:*)", tool: "Bash", argument: "git:*" });
});

test("argument matching treats the star as the only wildcard", () => {
  expect(matchArgument("*", "anything")).toBe(true);
  expect(matchArgument("", "anything")).toBe(true);
  expect(matchArgument("git:*", "git:log")).toBe(true);
  expect(matchArgument("git:*", "npm:log")).toBe(false);
  expect(matchArgument("a.b", "axb")).toBe(false);
  expect(matchArgument("a.b", "a.b")).toBe(true);
});

test("a grant without an argument allows the whole tool", () => {
  const grant = { source: "skill" as const, skill: "s", raw: "Read", tool: "Read" };
  expect(grantMatches(grant, "Read")).toBe(true);
  expect(grantMatches(grant, "Write")).toBe(false);
});

test("a scoped grant requires a matching argument", () => {
  const grant = { source: "skill" as const, skill: "s", raw: "Bash(git:*)", tool: "Bash", argument: "git:*" };
  expect(grantMatches(grant, "Bash", "git:log")).toBe(true);
  expect(grantMatches(grant, "Bash", "npm:i")).toBe(false);
  expect(grantMatches(grant, "Bash")).toBe(false);
});

test("the gate helper reports whether any grant admits the call", () => {
  const grants = grantsForSkill({ name: "s", allowedTools: ["Read", "Bash(git:*)"] });
  expect(isToolAllowedByGrants(grants, "Read")).toBe(true);
  expect(isToolAllowedByGrants(grants, "Bash", "git:log")).toBe(true);
  expect(isToolAllowedByGrants(grants, "Bash", "rm:rf")).toBe(false);
  expect(isToolAllowedByGrants(grants, "Write")).toBe(false);
  expect(ALLOWED_TOOLS_NOT_GRANTED_MESSAGE).toContain("were not granted");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
