// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/agents/observers.test.ts
// Responsibility:   Testy agentów obserwatorów: odczyt konfiguracji, warunek obserwacji, odczytowy charakter specyfikacji oraz licznik tur schedulera.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import {
  DEFAULT_OBSERVER_TYPE,
  ObserverScheduler,
  buildObserverSpec,
  observerAgentType,
  readObserverConfig,
  shouldObserve,
} from "@danaco-code-cli/engine/agents/observers.ts";
import { READ_ONLY_DISALLOWED } from "@danaco-code-cli/engine/agents/builtins.ts";
import type { ObserverConfig } from "@danaco-code-cli/engine/agents/shared-types.ts";

function config(over: Partial<ObserverConfig> = {}): ObserverConfig {
  return { enabled: true, agentType: "", everyNTurns: 3, ...over };
}

test("readObserverConfig is disabled by default and reads overrides", () => {
  expect(readObserverConfig({})).toEqual({ enabled: false, agentType: "", everyNTurns: 5 });
  const custom = readObserverConfig({
    DANACO_CODE_CLI_AGENT_OBSERVERS_ENABLE: "true",
    DANACO_CODE_CLI_AGENT_OBSERVER_TYPE: "Plan",
    DANACO_CODE_CLI_AGENT_OBSERVER_EVERY_TURNS: "4",
  });
  expect(custom).toEqual({ enabled: true, agentType: "Plan", everyNTurns: 4 });
});

test("observerAgentType falls back to the default when unset", () => {
  expect(observerAgentType(config())).toBe(DEFAULT_OBSERVER_TYPE);
  expect(observerAgentType(config({ agentType: "Plan" }))).toBe("Plan");
});

test("shouldObserve respects the enable flag, interval and turn", () => {
  expect(shouldObserve(config({ enabled: false }), 3)).toBe(false);
  expect(shouldObserve(config({ everyNTurns: 0 }), 3)).toBe(false);
  expect(shouldObserve(config(), 0)).toBe(false);
  expect(shouldObserve(config(), 3)).toBe(true);
  expect(shouldObserve(config(), 4)).toBe(false);
  expect(shouldObserve(config(), 6)).toBe(true);
});

test("a disabled observer builds no spec", () => {
  expect(buildObserverSpec(config({ enabled: false }), "s1", "watch", { launchMode: "nested", isolation: "inherit" })).toBeUndefined();
});

test("an enabled observer builds a read-only spec on the parent model", () => {
  const spec = buildObserverSpec(config({ agentType: "Plan" }), "s1", "watch", { launchMode: "nested", isolation: "inherit", parentId: "p1" });
  expect(spec).toBeDefined();
  if (!spec) return;
  expect(spec.role).toBe("Plan");
  expect(spec.modelCode).toBe("s1");
  expect(spec.disallowedTools).toEqual(READ_ONLY_DISALLOWED);
  expect(spec.omitDanacoMd).toBe(true);
  expect(spec.parentId).toBe("p1");
});

test("the scheduler fires on the configured interval and resets", () => {
  const scheduler = new ObserverScheduler(config({ everyNTurns: 2 }));
  expect(scheduler.tick()).toBe(false);
  expect(scheduler.tick()).toBe(true);
  expect(scheduler.currentTurn()).toBe(2);
  scheduler.reset();
  expect(scheduler.currentTurn()).toBe(0);
  expect(scheduler.tick()).toBe(false);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
