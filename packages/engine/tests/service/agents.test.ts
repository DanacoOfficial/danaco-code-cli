// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/service/agents.test.ts
// Responsibility:   Testy sprawdzają, że lista agentów odpowiada rejestrowi w kształcie oczekiwanym przez ekran operatora, a przebieg agenta zapisuje tylko zmiany stanu z limitem długości.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { AgentRegistry } from "@danaco-code-cli/engine/agents/registry.ts";
import type { AgentStatus } from "@danaco-code-cli/engine/agents/types.ts";
import { handleAgentsRequest, watchAgents } from "@danaco-code-cli/engine/service/agents.ts";

const BASE: AgentStatus = {
  id: "agent-a0000000000000001",
  state: "created",
  spec: {
    role: "researcher",
    modelCode: "s1",
    launchMode: "nested",
    isolation: "inherit",
    prompt: "look",
    parentId: "agent-a0000000000000000",
  } as AgentStatus["spec"],
  spent: { tokens: 0, costUsd: 0.25, toolCalls: 3, wallclockSeconds: 0 },
  createdAt: Date.UTC(2026, 10, 18),
};

test("the agent list maps registry statuses to operator rows", () => {
  const registry = new AgentRegistry();
  let clock = Date.UTC(2026, 10, 18, 1);
  const port = watchAgents(registry, () => clock, 10);
  registry.register(BASE);
  clock += 1000;
  registry.update(BASE.id, { state: "running" });
  const [row] = port.list();
  expect(row).toMatchObject({
    id: BASE.id,
    label: "researcher",
    role: "background",
    status: "running",
    model: "s1",
    cost_usd: 0.25,
    turns: 3,
    parent_id: "agent-a0000000000000000",
    updated_at: new Date(clock).toISOString(),
  });
});

test("the run keeps only state changes and at most the given number of events", () => {
  const registry = new AgentRegistry();
  const port = watchAgents(registry, () => 0, 2);
  registry.register(BASE);
  registry.update(BASE.id, { state: "running" });
  registry.update(BASE.id, { lastHeartbeat: 5 });
  registry.update(BASE.id, { state: "failed", error: "boom" });
  expect(port.runs(BASE.id)?.map((event) => event.kind)).toEqual(["running", "failed"]);
  expect(port.runs("missing")).toBeUndefined();
});

test("agent requests check the agent id and are unsupported without a port", () => {
  const registry = new AgentRegistry();
  const port = watchAgents(registry, () => 0, 5);
  expect(handleAgentsRequest({ subtype: "agents_list" }, port)).toEqual({
    ok: true,
    response: { agents: [] },
  });
  expect(handleAgentsRequest({ subtype: "agent_runs" }, port)).toEqual({
    ok: false,
    error: "agent_runs: agent_id must be a non-empty string",
  });
  expect(handleAgentsRequest({ subtype: "agent_runs", agent_id: "x" }, port)).toEqual({
    ok: false,
    error: "agent_runs: unknown agent: x",
  });
  expect(handleAgentsRequest({ subtype: "agents_list" }, undefined).ok).toBe(false);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
