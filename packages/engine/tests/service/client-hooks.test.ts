// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/service/client-hooks.test.ts
// Responsibility:   Testy sprawdzają, że hooki klienta trafiają do łańcucha hooków Code CLI, pytają klienta żądaniem `hook_callback` tylko dla pasujących zdarzeń i że jego odpowiedź staje się decyzją łańcucha.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { matches, registerClientHooks, toDecision } from "@danaco-code-cli/engine/service/client-hooks.ts";
import { createControlRequests } from "@danaco-code-cli/engine/service/requests.ts";
import { HookRegistry } from "@danaco-code-cli/engine/hooks/registry.ts";
import type { HookContext } from "@danaco-code-cli/engine/hooks/types.ts";
import { systemClock } from "@danaco-code-cli/shared/index.ts";

const PRE = { hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "ls" } };

test("a name list matcher needs equality and other matchers are regular expressions", () => {
  expect(matches(undefined, PRE)).toBe(true);
  expect(matches("*", PRE)).toBe(true);
  expect(matches("Read|Bash", PRE)).toBe(true);
  expect(matches("Read", PRE)).toBe(false);
  expect(matches("Ba.*", PRE)).toBe(true);
  expect(matches("(", PRE)).toBe(false);
  expect(matches("Read", { hook_event_name: "Stop" })).toBe(true);
  expect(matches("startup", { hook_event_name: "SessionStart", source: "startup" })).toBe(true);
});

test("a client answer becomes a hook decision", () => {
  const output = {
    systemMessage: "careful",
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny" as const,
      permissionDecisionReason: "not here",
      additionalContext: "extra",
      updatedInput: { command: "pwd" },
    },
  };
  expect(toDecision(output, PRE)).toEqual({
    action: "deny",
    reason: "not here",
    context: "extra",
    notice: "careful",
    mutatedInput: { ...PRE, tool_input: { command: "pwd" } },
  });
  const blocked = toDecision({ decision: "block", reason: "no" }, PRE);
  expect(blocked).toEqual({ action: "deny", reason: "no" });
  expect(toDecision({ continue: false, stopReason: "halt" }, PRE)).toEqual({
    action: "deny",
    reason: "halt",
  });
});

function context(): HookContext {
  return {
    target: "PreToolUse",
    sessionId: "s",
    signal: new AbortController().signal,
    clock: systemClock,
    hardKillOnBudget: false,
  };
}

test("a registered hook asks the client and is removed by the returned function", async () => {
  const written: Record<string, unknown>[] = [];
  const requests = createControlRequests({
    write: (row) => written.push(row as unknown as Record<string, unknown>),
    nextId: () => "r1",
  });
  const registry = new HookRegistry();
  const remove = registerClientHooks(
    registry,
    { PreToolUse: [{ matcher: "Bash", hookCallbackIds: ["cb1"], timeout: 5 }] },
    requests,
    60000,
  );
  const [handler] = registry.handlersFor("PreToolUse");
  expect(handler?.budgetMs).toBe(5000);
  const pending = handler?.run({ ...PRE, tool_use_id: "tu1" }, context());
  expect((written[0]?.request as Record<string, unknown>).callback_id).toBe("cb1");
  expect((written[0]?.request as Record<string, unknown>).tool_use_id).toBe("tu1");
  requests.receive({
    type: "control_response",
    response: { subtype: "success", request_id: "r1", response: { decision: "approve" } },
  });
  expect(await pending).toEqual({ action: "allow" });
  remove();
  expect(registry.handlersFor("PreToolUse").length).toBe(0);
});

test("a failing client denies only when the matcher asks to block", async () => {
  const requests = createControlRequests({ write: () => {}, nextId: () => "r1" });
  const registry = new HookRegistry();
  registerClientHooks(
    registry,
    { PreToolUse: [{ hookCallbackIds: ["cb1"], onFailure: "block" }] },
    requests,
    60000,
  );
  const [handler] = registry.handlersFor("PreToolUse");
  const pending = handler?.run(PRE, context());
  requests.receive({
    type: "control_response",
    response: { subtype: "error", request_id: "r1", error: "boom" },
  });
  const decision = await pending;
  expect(decision?.action).toBe("deny");
  expect(decision?.reason).toBe(
    "Hook callback cb1 failed: the SDK host replied with an error or an invalid answer.",
  );
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
