// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/permissions/decision.test.ts
// Responsibility:   Moduł decision.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { allow, ask, deny, modeReason, passthrough, reason, ruleReason } from "@danaco-code-cli/engine/permissions/decision.ts";
import type { PermissionRule, PermissionUpdate } from "@danaco-code-cli/engine/permissions/types.ts";

const rule: PermissionRule = { source: "managed", effect: "deny", tool: "Bash", content: "rm *" };
const update: PermissionUpdate = { type: "setMode", mode: "acceptEdits", destination: "session" };

test("reason constructors carry the type, the detail, the mode and the rule", () => {
  expect(reason("scope")).toEqual({ type: "scope" });
  expect(reason("policy", "prompts are off")).toEqual({ type: "policy", detail: "prompts are off" });
  expect(modeReason("plan")).toEqual({ type: "mode", mode: "plan" });
  expect(modeReason("dontAsk", "no prompt")).toEqual({ type: "mode", detail: "no prompt", mode: "dontAsk" });
  expect(ruleReason(rule)).toEqual({ type: "rule", rule });
  expect(ruleReason(rule, "denied")).toEqual({ type: "rule", detail: "denied", rule });
});

test("allow carries the updated input and the permission updates only when given", () => {
  expect(allow(reason("default"))).toEqual({ behavior: "allow", reason: { type: "default" } });
  expect(allow(reason("hook"), { command: "ls" })).toEqual({ behavior: "allow", reason: { type: "hook" }, updatedInput: { command: "ls" } });
  expect(allow(reason("hook"), undefined, [update])).toEqual({ behavior: "allow", reason: { type: "hook" }, updatedPermissions: [update] });
});

test("ask carries its options", () => {
  expect(ask(reason("default"))).toEqual({ behavior: "ask", reason: { type: "default" } });
  const options = { suggestions: ["hint"], permissionSuggestions: [update], suppressAlwaysAllowRule: true, checkIncomplete: true, blockedPath: "/etc/x", forwardToParent: true };
  expect(ask(reason("scope"), options)).toEqual({ behavior: "ask", reason: { type: "scope" }, ...options });
});

test("deny carries its options and passthrough only its reason", () => {
  expect(deny(reason("mcp", "blocked"))).toEqual({ behavior: "deny", reason: { type: "mcp", detail: "blocked" } });
  expect(deny(reason("scope"), { suggestions: ["hint"], blockedPath: "/etc/x" })).toEqual({ behavior: "deny", reason: { type: "scope" }, suggestions: ["hint"], blockedPath: "/etc/x" });
  expect(passthrough(reason("mode", "handled elsewhere"))).toEqual({ behavior: "passthrough", reason: { type: "mode", detail: "handled elsewhere" } });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
