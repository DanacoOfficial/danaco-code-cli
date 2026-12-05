// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/agents/manager.test.ts
// Responsibility:   Testy menedżera agentów: tworzenie w stanie created oraz uruchomienie z zużyciem i zakończeniem.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { AgentManager } from "@danaco-code-cli/engine/agents/manager.ts";
import { AgentRegistry } from "@danaco-code-cli/engine/agents/registry.ts";
import type { RunnerHooks, RunnerPort } from "@danaco-code-cli/engine/agents/contracts.ts";
import type { AgentSpec } from "@danaco-code-cli/engine/agents/types.ts";
import type { Clock } from "@danaco-code-cli/shared/index.ts";

const fixedClock: Clock = { now: () => 1, monotonicNow: () => 1, setTimeout: () => () => {} };

function spec(): AgentSpec {
  return {
    role: "executor",
    modelCode: "s1",
    launchMode: "nested",
    isolation: "inherit",
    prompt: "do x",
  };
}

test("create registers an agent in the created state", () => {
  const registry = new AgentRegistry();
  const runner: RunnerPort = { start() {}, pause() {}, resume() {}, stop() {} };
  const manager = new AgentManager({ registry, runner, clock: fixedClock });
  const status = manager.create(spec());
  expect(status.state).toBe("created");
  expect(manager.get(status.id)?.spec.role).toBe("executor");
});

test("start runs the runner, then its callbacks move the agent to running then done", () => {
  const registry = new AgentRegistry();
  let captured: RunnerHooks | undefined;
  const runner: RunnerPort = {
    start(_id, _spec, hooks) {
      captured = hooks;
    },
    pause() {},
    resume() {},
    stop() {},
  };
  const manager = new AgentManager({ registry, runner, clock: fixedClock });
  const status = manager.create(spec());
  manager.start(status.id);
  expect(manager.get(status.id)?.state).toBe("running");
  captured?.onSpent({ tokens: 5 });
  expect(manager.get(status.id)?.spent.tokens).toBe(5);
  captured?.onDone();
  expect(manager.get(status.id)?.state).toBe("done");
});

test("create gives the agent an id that the id classifier recognises as an agent", () => {
  const registry = new AgentRegistry();
  const runner: RunnerPort = { start() {}, pause() {}, resume() {}, stop() {} };
  const manager = new AgentManager({ registry, runner, clock: fixedClock });
  const status = manager.create(spec());
  expect(status.id).toMatch(/^agent-a[0-9a-f]{16}$/);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
