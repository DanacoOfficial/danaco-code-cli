// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/agents/builtins.test.ts
// Responsibility:   Testy wbudowanych typów agentów: model dziedziczony z pułapem oraz budowa specyfikacji.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import {
  EXPLORE,
  PLAN,
  resolveInheritedModel,
  specFromBuiltin,
} from "@danaco-code-cli/engine/agents/builtins.ts";

test("resolveInheritedModel returns an explicit model unchanged", () => {
  expect(resolveInheritedModel("o1", "s1", undefined, false)).toBe("o1");
});

test("resolveInheritedModel adopts the parent model when the agent model is inherit", () => {
  expect(resolveInheritedModel("inherit", "s1", undefined, false)).toBe("s1");
});

test("resolveInheritedModel lowers an inherited model to the cap when parent ranks above", () => {
  expect(resolveInheritedModel("inherit", "o-super", "opus", true)).toBe("opus");
});

test("resolveInheritedModel keeps the parent model when it does not rank above the cap", () => {
  expect(resolveInheritedModel("inherit", "s1", "opus", false)).toBe("s1");
});

test("the Explore and Plan built-ins are read-only and disallow write tools", () => {
  expect(EXPLORE.readOnly).toBe(true);
  expect(PLAN.readOnly).toBe(true);
  expect(EXPLORE.disallowedTools).toContain("write");
  expect(EXPLORE.omitDanacoMd).toBe(true);
});

test("specFromBuiltin carries the built-in source, read-only tools and inherit model", () => {
  const spec = specFromBuiltin(EXPLORE, "find the auth code", "nested", "inherit");
  expect(spec.source).toBe("built-in");
  expect(spec.modelCode).toBe("inherit");
  expect(spec.modelInheritCap).toBe("opus");
  expect(spec.disallowedTools).toContain("edit");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
