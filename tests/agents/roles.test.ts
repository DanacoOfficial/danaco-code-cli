// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy biblioteki ról: zestaw startowy oraz edycja ról w trakcie pracy.

import { expect, test } from "bun:test";
import { RoleLibrary, STARTER_ROLES } from "../../src/agents/roles.ts";

test("the starter library exposes the full starter role set", () => {
  const library = new RoleLibrary();
  expect(library.list().length).toBe(STARTER_ROLES.length);
  expect(library.has("coordinator")).toBe(true);
  expect(library.has("reviewer")).toBe(true);
});

test("a role can be added and removed at runtime", () => {
  const library = new RoleLibrary();
  library.add({ name: "auditor", description: "Audits conformance to policy." });
  expect(library.has("auditor")).toBe(true);
  expect(library.remove("auditor")).toBe(true);
  expect(library.has("auditor")).toBe(false);
});
