// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy cyklu życia agenta: dozwolone i niedozwolone przejścia między stanami.

import { expect, test } from "bun:test";
import { canTransition, transition } from "../../src/agents/lifecycle.ts";
import type { AgentState, AgentStatus } from "../../src/agents/types.ts";

function status(state: AgentState): AgentStatus {
  return {
    id: "agent-0000000000000000",
    state,
    spec: {
      role: "executor",
      modelCode: "s1",
      launchMode: "nested",
      isolation: "inherit",
      prompt: "p",
    },
    spent: { tokens: 0, costUsd: 0, toolCalls: 0, wallclockSeconds: 0 },
    createdAt: 0,
  };
}

test("a running agent is allowed to move to the paused state", () => {
  expect(canTransition("running", "paused")).toBe(true);
  const result = transition(status("running"), "paused");
  if (!result.ok) throw new Error("expected a transition");
  expect(result.value.state).toBe("paused");
});

test("a stopped agent is not allowed to move back to the running state", () => {
  expect(canTransition("stopped", "running")).toBe(false);
  const result = transition(status("stopped"), "running");
  expect(result.ok).toBe(false);
});
