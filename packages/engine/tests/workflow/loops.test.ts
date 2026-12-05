// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/workflow/loops.test.ts
// Responsibility:   Testy pętli i warunków stopu: zatrzymanie po turach, po wyczerpaniu oraz po osiągnięciu celu.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { runLoop } from "@danaco-code-cli/engine/workflow/loops.ts";
import { emptyLoopState, shouldStop } from "@danaco-code-cli/engine/workflow/stop-conditions.ts";
import { makeLoop } from "@danaco-code-cli/engine/workflow/nodes.ts";

test("runLoop stops after the configured number of turns", async () => {
  const loop = makeLoop("loop", "node-body0000000000", { kind: "turns", value: 3 }, 0);
  let count = 0;
  const state = await runLoop(loop, {
    runBody: async () => {
      count += 1;
      return {};
    },
  });
  expect(state.iteration).toBe(3);
  expect(count).toBe(3);
});

test("runLoop stops once a round produces no fresh results", async () => {
  const loop = makeLoop("loop", "node-body0000000000", { kind: "dry", value: 0 }, 10);
  const state = await runLoop(loop, { runBody: async () => ({ freshResults: 0 }) });
  expect(state.iteration).toBe(1);
});

test("shouldStop reports a stop once the goal has been reached", () => {
  const state = { ...emptyLoopState(), goalReached: true };
  expect(shouldStop({ kind: "goal", value: 0 }, state)).toBe(true);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
