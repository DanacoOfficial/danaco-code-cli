// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/agents/addressing.test.ts
// Responsibility:   Testy adresowania i wiadomości: uchwyty, transkrypt, adresowanie, dostarczanie i wynik narzędzia.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import {
  conversationAccess,
  deliveryResult,
  enrichToolUse,
  messagingEnabled,
  resolveAddress,
  resolveTeammate,
  transcriptAvailable,
} from "@danaco-code-cli/engine/agents/addressing.ts";
import type { LocalAgentHandle, TeammateHandle } from "@danaco-code-cli/engine/agents/addressing.ts";

const localAgent: LocalAgentHandle = {
  kind: "local_agent",
  agentId: "agent-a",
  agentType: "x",
  forkWorker: false,
};

const forkAgent: LocalAgentHandle = {
  kind: "local_agent",
  agentId: "agent-b",
  agentType: "x",
  forkWorker: true,
};

const teammate: TeammateHandle = {
  kind: "in_process_teammate",
  agentId: "agent-c",
  agentName: "ally",
  agentType: "x",
};

test("a non-fork local agent exposes its transcript and a fork worker does not", () => {
  expect(transcriptAvailable(localAgent)).toBe(true);
  expect(transcriptAvailable(forkAgent)).toBe(false);
});

test("a teammate exposes its transcript only when it has a resumable identifier", () => {
  expect(transcriptAvailable(teammate)).toBe(false);
  expect(transcriptAvailable({ ...teammate, resumableAgentId: "agent-c2" })).toBe(true);
});

test("conversation access is denied for an agent that is not owned by this session", () => {
  expect(conversationAccess(localAgent, false).available).toBe(false);
});

test("conversation access is granted for an owned agent with an available transcript", () => {
  expect(conversationAccess(localAgent, true).available).toBe(true);
});

test("an address resolves by name, by agent id, and by a live local session socket", () => {
  const byName = resolveAddress({ kind: "name", name: "ally" }, () => undefined);
  expect(byName).toEqual({ to: "ally" });
  const byAgent = resolveAddress({ kind: "agent", agentId: "agent-a" }, () => undefined);
  expect(byAgent).toEqual({ to: "agent-a" });
  const live = resolveAddress(
    { kind: "session", sessionId: "s1" },
    (id) => (id === "s1" ? "/sock" : undefined),
  );
  expect(live).toEqual({ to: "/sock" });
});

test("a session address passes a remote id through and rejects an unknown local id", () => {
  const remote = resolveAddress({ kind: "session", sessionId: "session_x" }, () => undefined);
  expect(remote).toEqual({ to: "session_x" });
  const unknown = resolveAddress({ kind: "session", sessionId: "nope" }, () => undefined);
  expect("reason" in unknown).toBe(true);
});

test("a teammate address with an at-sign and no live teammate is rejected with a reason", () => {
  expect("reason" in resolveTeammate("name@host", [])).toBe(true);
});

test("delivery reports delivered on success and a reason otherwise", () => {
  expect(deliveryResult({ success: true })).toEqual({ delivered: true });
  expect(deliveryResult({ deny: "blocked" })).toEqual({ delivered: false, reason: "blocked" });
  const bad = deliveryResult({ isError: true, message: "bad" });
  expect(bad).toEqual({ delivered: false, reason: "bad" });
});

test("messaging is enabled only when the session exposes the SendMessage tool", () => {
  expect(messagingEnabled(["SendMessage", "Read"])).toBe(true);
  expect(messagingEnabled(["Read"])).toBe(false);
});

test("a Task tool use is enriched with the agent id and duration while other tools are not", () => {
  const task = enrichToolUse(
    { toolUseId: "u1", tool: "Task" },
    { text: "ok", durationMs: 42 },
    () => "agent-x",
    ["Task"],
  );
  expect(task.agentId).toBe("agent-x");
  expect(task.durationMs).toBe(42);
  const read = enrichToolUse(
    { toolUseId: "u2", tool: "Read" },
    { isError: true },
    () => "agent-y",
    ["Task"],
  );
  expect(read.agentId).toBeUndefined();
  expect(read.isError).toBe(true);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
