// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy rejestru agentów: rejestracja, odczyt i emisja zdarzeń zmiany.

import { expect, test } from "bun:test";
import { AgentRegistry } from "../../src/agents/registry.ts";
import type { AgentId, AgentStatus } from "../../src/agents/types.ts";

function make(id: AgentId): AgentStatus {
  return {
    id,
    state: "created",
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

test("register then get returns the stored agent status", () => {
  const registry = new AgentRegistry();
  registry.register(make("agent-a"));
  expect(registry.get("agent-a")?.state).toBe("created");
  expect(registry.list().length).toBe(1);
});

test("register and update each emit a change event", () => {
  const registry = new AgentRegistry();
  let count = 0;
  registry.changed.subscribe(() => {
    count += 1;
  });
  registry.register(make("agent-b"));
  registry.update("agent-b", { state: "running" });
  expect(registry.get("agent-b")?.state).toBe("running");
  expect(count).toBe(2);
});
