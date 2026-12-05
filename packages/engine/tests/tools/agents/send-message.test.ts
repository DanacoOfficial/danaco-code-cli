// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/agents/send-message.test.ts
// Responsibility:   Testy narzędzia SendMessage: kierunki, nazwy zarezerwowane, adres sesji za uprawnieniem, broadcast oraz dostarczanie do skrzynki agenta i skrzynki sesji.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { resolveConfig } from "@danaco-code-cli/config/index.ts";
import { systemClock } from "@danaco-code-cli/shared/index.ts";
import { ToolError } from "@danaco-code-cli/engine/tools/tool.ts";
import type { PermissionDecision, ToolContext } from "@danaco-code-cli/engine/tools/tool.ts";
import { AgentStore } from "@danaco-code-cli/engine/tools/agents/store.ts";
import type { AgentRecord } from "@danaco-code-cli/engine/tools/agents/store.ts";
import {
  assertNoImpersonation,
  callerIdentity,
  classifyRecipient,
  directionFor,
  expandRecipients,
  runSendMessage,
  safeTarget,
  sendMessageTool,
} from "@danaco-code-cli/engine/tools/agents/send-message.ts";
import { makeTestEnv, sessionStore } from "./helpers.ts";
import type { AgentsTestEnv } from "./helpers.ts";

let env: AgentsTestEnv;
let sessionPath: string;
beforeEach(() => { env = makeTestEnv(); sessionPath = join(env.root, "sess"); mkdirSync(sessionPath, { recursive: true }); });
afterEach(() => env.cleanup());

/** Kontekst narzędzia ze środowiskiem testu, dodatkami i decyzją bramki. */
function ctx(extra: Record<string, string> = {}, decision?: PermissionDecision): ToolContext {
  return {
    config: resolveConfig({}),
    env: { ...env.env, ...extra },
    clock: systemClock,
    signal: new AbortController().signal,
    cwd: "/repo",
    session: { dir: sessionPath, id: "s1" },
    emit: () => {},
    permission: async () => decision ?? { behavior: "allow" },
  };
}

/** Zapisuje rekord agenta w magazynie sesji testu. */
function saveAgent(number: number): AgentRecord {
  const store = sessionStore("s1");
  const record: AgentRecord = {
    number, id: "id" + String(number), session: "s1", type: "wykonawca", model: "m", description: "work", task: "do the work in /repo and report.",
    state: "ready", startedAt: "2026-11-18T10:00:00Z", endedAt: "2026-11-18T10:03:00Z", systemAccount: "tester", modelAccount: "gateway",
    workingDirectory: "/repo", lastStep: "", result: "", error: "", turns: 1, runnerPid: 11, processPid: 22,
    role: "", roleName: "", effort: "", maxTurns: 0, budgetUsd: 0, writeScope: [], worktree: false, totalCostUsd: 0, notify: "finish",
    resumes: 0, cliSession: "cli", cliSessionCreated: true, channelKey: "k", lastRequest: null,
  };
  store.save(record);
  return record;
}

async function expectError(promise: Promise<unknown>, code: string): Promise<ToolError> {
  try {
    await promise;
  } catch (failure) {
    expect(failure).toBeInstanceOf(ToolError);
    expect((failure as ToolError).code).toBe(code);
    return failure as ToolError;
  }
  throw new Error("expected error " + code);
}

test("callerIdentity reads the subagent marker and name from the environment", () => {
  expect(callerIdentity({})).toEqual({ role: "main", name: "main" });
  expect(callerIdentity({ DANACO_SUBAGENT: "0" })).toEqual({ role: "main", name: "main" });
  expect(callerIdentity({ DANACO_SUBAGENT: "1", DANACO_CODE_CLI_AGENT_NAME: "worker-1" })).toEqual({ role: "agent", name: "worker-1" });
  expect(callerIdentity({ DANACO_SUBAGENT: "1" })).toEqual({ role: "agent", name: "agent" });
});

test("classifyRecipient recognises reserved names, numbers, sessions and names", () => {
  expect(classifyRecipient("main").kind).toBe("main");
  expect(classifyRecipient("team-lead").kind).toBe("lead");
  expect(classifyRecipient("user").kind).toBe("user");
  expect(classifyRecipient("system").kind).toBe("system");
  expect(classifyRecipient("session_abc").kind).toBe("session");
  expect(classifyRecipient("cse_abc").kind).toBe("session");
  expect(classifyRecipient("#3")).toEqual({ kind: "number", value: "#3", number: 3 });
  expect(classifyRecipient("7")).toEqual({ kind: "number", value: "7", number: 7 });
  expect(classifyRecipient("review-bot").kind).toBe("named");
  expect(() => classifyRecipient("   ")).toThrow("empty");
});

test("directionFor maps sender and recipient to a direction and rejects illegal combinations", () => {
  const main = { role: "main" as const, name: "main" };
  const agent = { role: "agent" as const, name: "worker-1" };
  expect(directionFor(main, "number")).toBe("main-to-agent");
  expect(directionFor(main, "session")).toBe("main-to-agent");
  expect(directionFor(agent, "main")).toBe("agent-to-main");
  expect(directionFor(agent, "lead")).toBe("agent-to-lead");
  expect(directionFor(agent, "number")).toBe("agent-to-agent");
  expect(() => directionFor(main, "user")).toThrow("reserved");
  expect(() => directionFor(main, "system")).toThrow("reserved");
  expect(() => directionFor(main, "main")).toThrow("itself");
  expect(() => directionFor(main, "lead")).toThrow("itself");
});

test("expandRecipients validates to, recipients and their combination", () => {
  expect(expandRecipients({ to: "3" }, 20)).toEqual(["3"]);
  expect(expandRecipients({ recipients: ["a", "b"] }, 20)).toEqual(["a", "b"]);
  expect(() => expandRecipients({ to: "3", recipients: ["a"] }, 20)).toThrow("not both");
  expect(() => expandRecipients({ recipients: [] }, 20)).toThrow("empty");
  expect(() => expandRecipients({ recipients: ["a", "b", "c"] }, 2)).toThrow("limit");
  expect(() => expandRecipients({ recipients: [3] }, 20)).toThrow("string");
  expect(() => expandRecipients({}, 20)).toThrow("Provide");
});

test("assertNoImpersonation blocks an agent using a reserved name and safeTarget sanitises", () => {
  expect(() => assertNoImpersonation({ role: "agent", name: "main" })).toThrow("reserved");
  expect(assertNoImpersonation({ role: "agent", name: "worker-1" })).toBeUndefined();
  expect(assertNoImpersonation({ role: "main", name: "main" })).toBeUndefined();
  expect(safeTarget("team-lead")).toBe("team-lead");
  expect(safeTarget("a/b c")).toBe("a_b_c");
  expect(safeTarget("///")).toBe("___");
  expect(safeTarget("..")).toBe("inbox");
  expect(safeTarget(".")).toBe("inbox");
});

test("SendMessage to a dot-only name stays inside the session inbox directory", async () => {
  const result = await runSendMessage({ to: "..", text: "please review" }, ctx());
  const delivery = (result.data as { deliveries: Array<{ path: string }> }).deliveries[0]!;
  expect(delivery.path.startsWith(join(sessionPath, "inbox", "inbox"))).toBe(true);
  expect(existsSync(join(sessionPath, "0001.json"))).toBe(false);
});

test("SendMessage to an agent number delivers to its mailbox", async () => {
  saveAgent(3);
  const result = await runSendMessage({ to: "3", text: "apply variant B" }, ctx());
  expect((result.data as { deliveries: Array<{ via: string }> }).deliveries[0]!.via).toBe("agent-mailbox");
  expect(sessionStore("s1").hasPendingMessage(3)).toBe(true);
});

test("SendMessage to an unknown agent number fails with not_found", async () => {
  await expectError(runSendMessage({ to: "9", text: "hello there now" }, ctx()), "not_found");
});

test("SendMessage to a named peer without a roster entry writes to the session inbox", async () => {
  const result = await runSendMessage({ to: "review-bot", text: "please review" }, ctx());
  const delivery = (result.data as { deliveries: Array<{ via: string; path: string }> }).deliveries[0]!;
  expect(delivery.via).toBe("session-inbox");
  expect(existsSync(delivery.path)).toBe(true);
  expect(readdirSync(join(sessionPath, "inbox", "review-bot")).length).toBe(1);
});

test("SendMessage to a named peer with a roster entry reaches the mapped agent mailbox", async () => {
  const doc = { version: 1, state: "active", id: "t1", orders: [{ nr: 5, rola: "executor", nazwa: "review-bot", stan: "pracuje" }], roles: {} };
  writeFileSync(join(sessionPath, "zespol.json"), JSON.stringify(doc));
  const result = await runSendMessage({ to: "review-bot", text: "please review" }, ctx());
  expect((result.data as { deliveries: Array<{ via: string }> }).deliveries[0]!.via).toBe("agent-mailbox");
  expect(sessionStore("s1").hasPendingMessage(5)).toBe(true);
});

test("SendMessage broadcasts to several recipients and records the notify-when-idle flag", async () => {
  saveAgent(3);
  const result = await runSendMessage({ recipients: ["3", "main-watcher"], text: "status please", notify_when_idle: true }, ctx());
  const data = result.data as { broadcast: boolean; notifyWhenIdle: boolean; deliveries: unknown[] };
  expect(data.broadcast).toBe(true);
  expect(data.notifyWhenIdle).toBe(true);
  expect(data.deliveries.length).toBe(2);
});

test("SendMessage rejects reserved user and system addresses and a missing text", async () => {
  await expectError(runSendMessage({ to: "user", text: "hi there friend" }, ctx()), "invalid_argument");
  await expectError(runSendMessage({ to: "system", text: "hi there friend" }, ctx()), "invalid_argument");
  await expectError(runSendMessage({ to: "3" }, ctx()), "invalid_argument");
});

test("a subagent cannot impersonate a reserved name", async () => {
  await expectError(runSendMessage({ to: "3", text: "hi there friend" }, ctx({ DANACO_SUBAGENT: "1", DANACO_CODE_CLI_AGENT_NAME: "main" })), "invalid_argument");
});

test("SendMessage to a remote session needs the flag and permission, then writes the remote inbox", async () => {
  await expectError(runSendMessage({ to: "session_remote1", text: "ping the session" }, ctx()), "permission");
  const result = await runSendMessage({ to: "session_remote1", text: "ping the session" }, ctx({ DANACO_CODE_CLI_TEAM_REMOTE_SESSION: "true" }));
  const delivery = (result.data as { deliveries: Array<{ via: string; path: string }> }).deliveries[0]!;
  expect(delivery.via).toBe("remote");
  expect(existsSync(delivery.path)).toBe(true);
});

test("SendMessage denied by the gate delivers nothing", async () => {
  saveAgent(3);
  await expectError(runSendMessage({ to: "3", text: "apply variant B" }, ctx({}, { behavior: "deny", reason: "no" })), "permission");
  expect(sessionStore("s1").hasPendingMessage(3)).toBe(false);
});

test("an agent can message the lead, landing agent-to-lead in the session inbox", async () => {
  const context = ctx({ DANACO_SUBAGENT: "1", DANACO_CODE_CLI_AGENT_NAME: "worker-1" });
  const result = await runSendMessage({ to: "team-lead", text: "requesting approval" }, context);
  const delivery = (result.data as { deliveries: Array<{ direction: string; via: string; path: string }> }).deliveries[0]!;
  expect(delivery.direction).toBe("agent-to-lead");
  expect(delivery.via).toBe("session-inbox");
  expect(existsSync(delivery.path)).toBe(true);
});

test("the SendMessage definition exposes its schema and side effects", () => {
  const tool = sendMessageTool(50000, 20);
  expect(tool.name).toBe("SendMessage");
  expect(tool.sideEffects).toBe("write");
  expect(tool.inputSchema.required).toEqual(["text"]);
  expect(Object.keys(tool.inputSchema.properties)).toContain("recipients");
  expect(tool.description).toContain("any direction");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
