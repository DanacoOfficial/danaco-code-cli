// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/engine/autonomous-loop.test.ts
// Responsibility:   Testy preludium trybu autonomicznego /loop oraz trybu uprawnień bubble w definicjach agentów i rangach forka.
// Dependencies:     bun:test; moduły engine/autonomous-loop, tools/agents/fork.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { AUTONOMOUS_LOOP_SENTINEL, autonomousLoopPreamble, expandAutonomousLoop, isAutonomousLoop } from "@danaco-code-cli/engine/engine/autonomous-loop.ts";
import { PERMISSION_RANK, clampPermissionMode } from "@danaco-code-cli/engine/tools/agents/fork.ts";

test("sentinel rozwija się w preludium systemowe, a reszta treści zostaje zadaniem tury", () => {
  const expanded = expandAutonomousLoop(AUTONOMOUS_LOOP_SENTINEL + " Sprawdź CI dla PR #26.");
  expect(expanded.startsWith("<system-reminder>\n")).toBe(true);
  expect(expanded).toContain("opiekun rozpoczętej pracy, nie inicjator");
  expect(expanded).toContain("komentarze przeglądu, napraw czerwone CI, rozwiąż konflikty");
  expect(expanded.endsWith("</system-reminder>\n\nSprawdź CI dla PR #26.")).toBe(true);
  expect(expanded).not.toContain(AUTONOMOUS_LOOP_SENTINEL + " Sprawdź");
  expect(expanded).not.toContain("Pętla trwała");
});

test("wariant persistent dokłada instrukcję kolejnego wybudzenia z tym samym znacznikiem", () => {
  const expanded = expandAutonomousLoop(AUTONOMOUS_LOOP_SENTINEL + " persistent");
  expect(expanded).toContain("Pętla trwała");
  expect(expanded).toContain("„" + AUTONOMOUS_LOOP_SENTINEL + " persistent”");
  expect(expanded.endsWith("</system-reminder>")).toBe(true);
  expect(autonomousLoopPreamble("persistent").length).toBeGreaterThan(autonomousLoopPreamble().length);
});

test("treść bez znacznika wraca bez zmian", () => {
  expect(isAutonomousLoop("Odczytaj log")).toBe(false);
  expect(expandAutonomousLoop("Odczytaj log")).toBe("Odczytaj log");
});

test("tryb bubble ma rangę poniżej default i nie podnosi uprawnień dziecka", () => {
  expect(PERMISSION_RANK.indexOf("bubble")).toBe(PERMISSION_RANK.indexOf("default") - 1);
  expect(clampPermissionMode("acceptEdits", "bubble")).toBe("bubble");
  expect(clampPermissionMode("bubble", "acceptEdits")).toBe("bubble");
  expect(clampPermissionMode("bubble", undefined)).toBe("bubble");
  expect(clampPermissionMode("plan", "bubble")).toBe("plan");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
