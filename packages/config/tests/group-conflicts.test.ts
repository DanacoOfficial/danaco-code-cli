// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/config/tests/group-conflicts.test.ts
// Responsibility:   Test spójności definicji zmiennych w całym projekcie: każdy moduł definiujący grupę jest ładowany, a zmienna opisana w dwóch miejscach musi mieć ten sam rodzaj i tę samą wartość domyślną.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { findMemberConflicts } from "@danaco-code-cli/config/group.ts";
import { loadAllGroups } from "../../../tools/config/load-groups.ts";

test("a member described twice with a different kind or fallback is reported", () => {
  const conflicts = findMemberConflicts([
    { group: "SAMPLE", head: "DANACO_CODE_CLI_SAMPLE", members: { PORT: { kind: "number", fallback: 1 } } },
    { group: "SAMPLE", head: "DANACO_CODE_CLI_SAMPLE", members: { PORT: { kind: "number", fallback: 2 } } },
  ]);
  expect(conflicts.map((conflict) => conflict.name)).toEqual(["DANACO_CODE_CLI_SAMPLE_PORT"]);
});

test("every group defined across the project describes each member consistently", async () => {
  const groups = await loadAllGroups();
  expect(groups.length).toBeGreaterThan(20);
  const report = findMemberConflicts(groups).map((c) => `${c.name}: ${c.definitions.map((d) => JSON.stringify(d)).join(" | ")}`);
  expect(report).toEqual([]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
