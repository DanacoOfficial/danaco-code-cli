// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/plugins/plugin-hooks.test.ts
// Responsibility:   Moduł plugin-hooks.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { HookRegistry } from "@danaco-code-cli/engine/hooks/registry.ts";
import type { HookContext, HookDecision } from "@danaco-code-cli/engine/hooks/types.ts";
import { systemClock } from "@danaco-code-cli/shared/index.ts";
import {
  hookTargetFor,
  matchesTool,
  parseHooksFile,
  registerPluginHooks,
} from "@danaco-code-cli/engine/plugins/plugin-hooks.ts";
import type { PluginHookSpec } from "@danaco-code-cli/engine/plugins/plugin-hooks.ts";

function context(): HookContext {
  return { target: "PreToolUse", sessionId: "s", signal: new AbortController().signal, clock: systemClock, hardKillOnBudget: false };
}

test("hookTargetFor maps each capability to a core target", () => {
  expect(hookTargetFor("tool.describe")).toBe("tool.describe");
  expect(hookTargetFor("tool.call")).toBe("PreToolUse");
  expect(hookTargetFor("tool.check")).toBe("PermissionRequest");
});

test("matchesTool handles wildcard, list and regex forms", () => {
  expect(matchesTool("", "Bash")).toBe(true);
  expect(matchesTool("*", undefined)).toBe(true);
  expect(matchesTool("Bash", undefined)).toBe(false);
  expect(matchesTool("Bash", "Bash")).toBe(true);
  expect(matchesTool("Read|Bash", "Bash")).toBe(true);
  expect(matchesTool("/^B/", "Bash")).toBe(true);
  expect(matchesTool("/^B/", "Read")).toBe(false);
  expect(matchesTool("/(/", "Bash")).toBe(false);
});

test("parseHooksFile reads capabilities and collects unknown keys", () => {
  const raw = JSON.stringify({
    "tool.call": [{ name: "c", matcher: "Bash", command: "echo", timeout: 10 }],
    "tool.describe": [{}],
    custom: [{}],
  });
  const result = parseHooksFile(raw);
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.value.specs).toHaveLength(2);
  expect(result.value.ignored).toEqual(["custom"]);
  expect(result.value.specs[0]).toEqual({ capability: "tool.call", name: "c", matcher: "Bash", command: "echo", timeoutMs: 10 });
});

test("parseHooksFile rejects malformed files", () => {
  expect(parseHooksFile("{bad").ok).toBe(false);
  expect(parseHooksFile("[]").ok).toBe(false);
  expect(parseHooksFile(JSON.stringify({ "tool.call": {} })).ok).toBe(false);
  expect(parseHooksFile(JSON.stringify({ "tool.call": [1] })).ok).toBe(false);
  expect(parseHooksFile(JSON.stringify({ "tool.call": [{ name: 2 }] })).ok).toBe(false);
  expect(parseHooksFile(JSON.stringify({ "tool.call": [{ timeout: -1 }] })).ok).toBe(false);
  expect(parseHooksFile(JSON.stringify({ "tool.call": [{ timeout: "x" }] })).ok).toBe(false);
});

test("registerPluginHooks wires handlers to mapped targets and runs the runner", async () => {
  const registry = new HookRegistry();
  const calls: string[] = [];
  const specs: PluginHookSpec[] = [
    { capability: "tool.describe", name: "d" },
    { capability: "tool.call", name: "c", matcher: "Bash" },
    { capability: "tool.check", name: "k" },
  ];
  const runner = (spec: PluginHookSpec, payload: unknown): HookDecision => {
    calls.push(`${spec.name}:${JSON.stringify(payload)}`);
    return { action: "deny" };
  };
  const registered = registerPluginHooks(registry, "myplugin", specs, { runner });
  expect(registered.count).toBe(3);
  expect(registered.targets).toEqual(["tool.describe", "PreToolUse", "PermissionRequest"]);

  const preHandlers = registry.handlersFor("PreToolUse");
  expect(preHandlers).toHaveLength(1);
  expect(preHandlers[0]?.name).toBe("myplugin:c");
  expect(preHandlers[0]?.isCore).toBeUndefined();

  const matched = await preHandlers[0]?.run({ tool: "Bash" }, context());
  expect(matched).toEqual({ action: "deny" });
  const skipped = await preHandlers[0]?.run({ tool: "Other" }, context());
  expect(skipped).toBeUndefined();
  expect(calls).toEqual(['c:{"tool":"Bash"}']);

  registered.dispose();
  expect(registry.handlersFor("PreToolUse")).toHaveLength(0);
  expect(registry.handlersFor("tool.describe")).toHaveLength(0);
});

test("a matcher skips a payload that carries no tool name", async () => {
  const registry = new HookRegistry();
  let ran = false;
  const runner = (): HookDecision | void => {
    ran = true;
  };
  registerPluginHooks(registry, "p", [{ capability: "tool.call", name: "c", matcher: "Bash" }], { runner });
  const handler = registry.handlersFor("PreToolUse")[0];
  const out = await handler?.run({ other: "x" }, context());
  expect(out).toBeUndefined();
  expect(ran).toBe(false);
});

test("a handler without a matcher always invokes the runner", async () => {
  const registry = new HookRegistry();
  let invoked = false;
  const runner = (): HookDecision | void => {
    invoked = true;
  };
  registerPluginHooks(registry, "p", [{ capability: "tool.check", name: "k" }], { runner, budgetMs: 1000 });
  const handlers = registry.handlersFor("PermissionRequest");
  await handlers[0]?.run({}, context());
  expect(invoked).toBe(true);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
