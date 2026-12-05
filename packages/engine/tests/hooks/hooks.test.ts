// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/hooks/hooks.test.ts
// Responsibility:   Moduł hooks.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { systemClock } from "@danaco-code-cli/shared/index.ts";
import type { Clock } from "@danaco-code-cli/shared/index.ts";
import { dispatch } from "@danaco-code-cli/engine/hooks/dispatcher.ts";
import { HookRegistry } from "@danaco-code-cli/engine/hooks/registry.ts";
import type { HookContext, HookHandler } from "@danaco-code-cli/engine/hooks/types.ts";

function context(overrides?: Partial<HookContext>): HookContext {
  return {
    target: "PreToolUse",
    sessionId: "session-1",
    signal: new AbortController().signal,
    clock: systemClock,
    hardKillOnBudget: false,
    ...overrides,
  };
}

const immediateClock: Clock = {
  now: () => 0,
  monotonicNow: () => 0,
  setTimeout: (callback) => {
    callback();
    return () => {};
  },
};

test("dispatch threads mutatedInput through the chain and returns allow when no handler objects", async () => {
  const append = (name: string): HookHandler => ({
    name,
    budgetMs: 1000,
    run: (payload) => ({ mutatedInput: [...(payload as string[]), name] }),
  });
  const result = await dispatch([append("first"), append("second")], [], context());
  expect(result.action).toBe("allow");
  expect(result.input).toEqual(["first", "second"]);
});

test("dispatch short-circuits and stops the chain when a handler denies", async () => {
  const deny: HookHandler = { name: "deny", budgetMs: 1000, run: () => ({ action: "deny", reason: "blocked" }) };
  const after: HookHandler = { name: "after", budgetMs: 1000, run: () => ({ mutatedInput: "must-not-run" }) };
  const result = await dispatch([deny, after], "input", context());
  expect(result.action).toBe("deny");
  expect(result.reason).toBe("blocked");
  expect(result.input).toBe("input");
});

test("dispatch collects a view emitted by a handler and keeps processing", async () => {
  const withView: HookHandler = {
    name: "viewer",
    budgetMs: 1000,
    run: () => ({ view: { version: 1, root: { kind: "panel", props: {} } } }),
  };
  const result = await dispatch([withView], "input", context());
  expect(result.views.length).toBe(1);
  expect(result.action).toBe("allow");
});

test("dispatch skips a handler that exceeds its budget when hard kill is off", async () => {
  const stuck: HookHandler = { name: "stuck", budgetMs: 10, run: () => new Promise<void>(() => {}) };
  const result = await dispatch([stuck], "input", context({ clock: immediateClock, hardKillOnBudget: false }));
  expect(result.action).toBe("allow");
});

test("dispatch denies when a handler exceeds its budget and hard kill is on", async () => {
  const stuck: HookHandler = { name: "stuck", budgetMs: 10, run: () => new Promise<void>(() => {}) };
  const result = await dispatch([stuck], "input", context({ clock: immediateClock, hardKillOnBudget: true }));
  expect(result.action).toBe("deny");
  expect(result.reason).toContain("budget");
});

test("dispatch skips a handler that throws synchronously and continues the chain", async () => {
  const broken: HookHandler = {
    name: "broken",
    budgetMs: 1000,
    run: () => {
      throw new Error("synchronous failure");
    },
  };
  const after: HookHandler = { name: "after", budgetMs: 1000, run: () => ({ mutatedInput: "reached" }) };
  const result = await dispatch([broken, after], "input", context());
  expect(result.action).toBe("allow");
  expect(result.input).toBe("reached");
  expect(result.notices).toEqual(["hook broken pominięty: błąd wykonania"]);
});

test("dispatch skips a handler whose promise is rejected and continues the chain", async () => {
  const rejected: HookHandler = { name: "rejected", budgetMs: 1000, run: () => Promise.reject(new Error("asynchronous failure")) };
  const after: HookHandler = { name: "after", budgetMs: 1000, run: () => ({ mutatedInput: "reached" }) };
  const result = await dispatch([rejected, after], "input", context());
  expect(result.input).toBe("reached");
  expect(result.notices).toEqual(["hook rejected pominięty: błąd wykonania"]);
});

test("the registry orders core handlers after plugin handlers and supports forget", () => {
  const registry = new HookRegistry();
  const core: HookHandler = { name: "core", isCore: true, budgetMs: 1, run: () => undefined };
  const plugin: HookHandler = { name: "plugin", budgetMs: 1, run: () => undefined };
  const detach = registry.register("PreToolUse", core);
  registry.register("PreToolUse", plugin);
  expect(registry.handlersFor("PreToolUse").map((handler) => handler.name)).toEqual(["plugin", "core"]);
  detach();
  expect(registry.handlersFor("PreToolUse").map((handler) => handler.name)).toEqual(["plugin"]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
