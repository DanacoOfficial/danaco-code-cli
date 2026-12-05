// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/plugins/enable.test.ts
// Responsibility:   Moduł enable.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { decideEnable, evaluateEnable } from "@danaco-code-cli/engine/plugins/enable.ts";

test("an explicit plugin directory is always enabled", () => {
  const decision = decideEnable({ name: "x", origin: "dir", enabled: [] });
  expect(decision.enabled).toBe(true);
  expect(decision.reason).toContain("explicit");
});

test("a built-in tool plugin is enabled without the enabled list", () => {
  expect(decideEnable({ name: "files", origin: "builtin", enabled: [] })).toEqual({ enabled: true, reason: "built-in tool plugin" });
});

test("a container plugin is disabled unless listed", () => {
  expect(decideEnable({ name: "x", origin: "container", enabled: [] }).enabled).toBe(false);
  expect(decideEnable({ name: "x", origin: "container", enabled: ["y"] }).enabled).toBe(false);
  expect(decideEnable({ name: "x", origin: "container", enabled: ["x"] }).enabled).toBe(true);
});

test("a marketplace-qualified entry only matches its marketplace", () => {
  expect(decideEnable({ name: "x", marketplace: "mk", origin: "container", enabled: ["x@mk"] }).enabled).toBe(true);
  expect(decideEnable({ name: "x", marketplace: "other", origin: "container", enabled: ["x@mk"] }).enabled).toBe(false);
  expect(decideEnable({ name: "x", origin: "container", enabled: ["x@mk"] }).enabled).toBe(false);
});

test("a disable entry overrides an earlier enable and last match wins", () => {
  expect(decideEnable({ name: "x", origin: "container", enabled: ["x", "-x"] }).enabled).toBe(false);
  expect(decideEnable({ name: "x", origin: "container", enabled: ["-x", "x"] }).enabled).toBe(true);
  expect(decideEnable({ name: "x", origin: "container", enabled: ["!x"] }).reason).toContain("disabled");
});

test("evaluateEnable keeps order and reports per-candidate decisions", () => {
  const evaluated = evaluateEnable(
    [
      { name: "a", origin: "dir" as const },
      { name: "b", origin: "container" as const },
      { name: "c", marketplace: "mk", origin: "container" as const },
    ],
    ["c@mk"],
  );
  expect(evaluated.map((item) => item.decision.enabled)).toEqual([true, false, true]);
  expect(evaluated[0]?.candidate.name).toBe("a");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
