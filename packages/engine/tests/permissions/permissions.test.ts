// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/permissions/permissions.test.ts
// Responsibility:   Moduł permissions.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll, expect, test } from "bun:test";
import { evaluate } from "@danaco-code-cli/engine/permissions/gate.ts";
import type { GateContext } from "@danaco-code-cli/engine/permissions/gate.ts";
import { disabledClassifier } from "@danaco-code-cli/engine/permissions/classifier.ts";
import type { SafetyClassifier } from "@danaco-code-cli/engine/permissions/classifier.ts";
import type { PermissionRule } from "@danaco-code-cli/engine/permissions/rules.ts";
import { evaluateRules, ruleMatches } from "@danaco-code-cli/engine/permissions/rules.ts";
import { validateForAcceptEdits } from "@danaco-code-cli/engine/permissions/command.ts";
import { passthrough, reason } from "@danaco-code-cli/engine/permissions/decision.ts";
import { autoAcceptsEdits, isPermissionMode, skipsConfirmation, toPermissionMode } from "@danaco-code-cli/engine/permissions/modes.ts";
import { contextIn, createWorkspace, request } from "./gate-fixture.ts";

const workspace = createWorkspace();
afterAll(() => workspace.cleanup());

function gate(overrides?: Partial<GateContext>): GateContext {
  return contextIn(workspace, overrides);
}

test("the gate allows without prompting when bypass mode is active and available off remote", async () => {
  const decision = await evaluate(request(), gate({ mode: "bypassPermissions", isBypassAvailable: true }));
  expect(decision.behavior).toBe("allow");
  expect(decision.reason.type).toBe("mode");
});

test("the gate ignores bypass mode when it is not available and asks by default", async () => {
  const decision = await evaluate(request(), gate({ mode: "bypassPermissions", isBypassAvailable: false }));
  expect(decision.behavior).toBe("ask");
  expect(decision.reason.type).toBe("default");
});

test("the gate ignores bypass mode for remote execution even when available", async () => {
  const decision = await evaluate(
    request(),
    gate({ mode: "bypassPermissions", isBypassAvailable: true, forRemoteExecution: true }),
  );
  expect(decision.behavior).toBe("ask");
});

test("the gate allows a tool that matches an exact always-allow entry", async () => {
  const decision = await evaluate(request({ tool: "Read" }), gate({ alwaysAllow: ["Read"] }));
  expect(decision.behavior).toBe("allow");
  expect(decision.reason.detail).toContain("always-allow");
});

test("the gate allows a scoped MCP tool through an always-allow wildcard for its server", async () => {
  const decision = await evaluate(request({ tool: "mcp__files__read" }), gate({ alwaysAllow: ["mcp__files__*"] }));
  expect(decision.behavior).toBe("allow");
});

test("a deny rule takes precedence over an allow rule for the same tool", async () => {
  const rules: PermissionRule[] = [
    { source: "user", tool: "Bash", effect: "allow" },
    { source: "managed", tool: "Bash", effect: "deny" },
  ];
  const decision = await evaluate(request(), gate({ rules }));
  expect(decision.behavior).toBe("deny");
  expect(decision.reason.type).toBe("rule");
});

test("an ask rule makes the gate request confirmation", async () => {
  const rules: PermissionRule[] = [{ source: "session", tool: "Bash", effect: "ask" }];
  const decision = await evaluate(request(), gate({ rules }));
  expect(decision.behavior).toBe("ask");
  expect(decision.reason.type).toBe("rule");
});

test("a disabled classifier does not influence the decision", async () => {
  const decision = await evaluate(request(), gate());
  expect(decision.behavior).toBe("ask");
  expect(decision.reason.type).toBe("default");
});

test("an enabled classifier that rejects the request denies it and forwards suggestions", async () => {
  const classifier: SafetyClassifier = {
    enabled: true,
    classify: async () => ({ approvable: false, reason: "looks destructive", suggestions: ["narrow the command"] }),
  };
  const decision = await evaluate(request(), gate({ classifier, classifierScope: "all" }));
  expect(decision.behavior).toBe("deny");
  expect(decision.reason.type).toBe("safetyCheck");
  expect(decision.suggestions).toEqual(["narrow the command"]);
});

test("an enabled classifier that cannot complete asks with the incomplete-check flag set", async () => {
  const classifier: SafetyClassifier = { enabled: true, classify: async () => ({ approvable: false, incomplete: true }) };
  const decision = await evaluate(request(), gate({ classifier, classifierScope: "all" }));
  expect(decision.behavior).toBe("ask");
  expect(decision.checkIncomplete).toBe(true);
});

test("accept-edits mode auto-accepts a configured edit tool", async () => {
  const decision = await evaluate(request({ tool: "Write", input: { path: "a.ts" } }), gate({ mode: "acceptEdits" }));
  expect(decision.behavior).toBe("allow");
  expect(decision.reason.type).toBe("mode");
});

test("accept-edits mode auto-accepts a safe shell command but not a destructive one", async () => {
  const safe = await evaluate(request({ command: "ls -la && cat file.txt" }), gate({ mode: "acceptEdits" }));
  expect(safe.behavior).toBe("allow");
  const destructive = await evaluate(request({ command: "rm -rf /" }), gate({ mode: "acceptEdits" }));
  expect(destructive.behavior).toBe("ask");
});

test("accept-edits mode accepts a simple touch but defers a touch with a command substitution", async () => {
  expect(validateForAcceptEdits("touch a.ts b.ts")).toBe("allow");
  expect(validateForAcceptEdits("touch $(rm -rf /)")).toBe("passthrough");
});

test("dont-ask mode denies a call that would need a prompt", async () => {
  const decision = await evaluate(request(), gate({ mode: "dontAsk" }));
  expect(decision.behavior).toBe("deny");
  expect(decision.reason.type).toBe("mode");
  expect(decision.reason.mode).toBe("dontAsk");
});

test("the default mode asks for confirmation", async () => {
  const decision = await evaluate(request(), gate());
  expect(decision.behavior).toBe("ask");
  expect(decision.reason.type).toBe("default");
});

test("evaluateRules returns undefined when no rule matches the tool", () => {
  const rules: PermissionRule[] = [{ source: "user", tool: "Read", effect: "allow" }];
  expect(evaluateRules(rules, "Bash")).toBeUndefined();
});

test("mode helpers recognize valid modes and fall back for invalid ones", () => {
  expect(isPermissionMode("acceptEdits")).toBe(true);
  expect(isPermissionMode("nonsense")).toBe(false);
  expect(toPermissionMode("nonsense")).toBe("default");
  expect(toPermissionMode("dontAsk")).toBe("dontAsk");
  expect(autoAcceptsEdits("acceptEdits")).toBe(true);
  expect(autoAcceptsEdits("default")).toBe(false);
  expect(skipsConfirmation("bypassPermissions")).toBe(true);
  expect(skipsConfirmation("default")).toBe(false);
});

test("the passthrough constructor carries its reason", () => {
  const decision = passthrough(reason("mode", "handled elsewhere"));
  expect(decision.behavior).toBe("passthrough");
  expect(decision.reason.detail).toBe("handled elsewhere");
});

test("a content-scoped rule matches only when the request content is identical", () => {
  const rule = { source: "session", tool: "Bash", effect: "allow", content: "ls" } as const;
  expect(ruleMatches(rule, "Bash", "ls")).toBe(true);
  expect(ruleMatches(rule, "Bash", "rm")).toBe(false);
  expect(ruleMatches(rule, "Bash")).toBe(false);
});

test("the disabled classifier never approves a request", async () => {
  const verdict = await disabledClassifier.classify(request());
  expect(verdict.approvable).toBe(false);
  expect(verdict.incomplete).toBe(true);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
