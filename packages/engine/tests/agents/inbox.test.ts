// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/agents/inbox.test.ts
// Responsibility:   Testy skrzynki, pollera i protokołu zamknięcia oraz programowej orkiestracji kontekstów.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import {
  MemoryMailbox,
  TEAM_LEAD,
  assertSender,
  createPoller,
  isReservedName,
  pollOnce,
  requestPlanApproval,
  requestShutdown,
  respondPlanApproval,
  respondShutdown,
} from "@danaco-code-cli/engine/agents/inbox.ts";
import type { InboxEnvelope } from "@danaco-code-cli/engine/agents/inbox.ts";
import { createContextApi } from "@danaco-code-cli/engine/agents/context-api.ts";
import type { ContextReader } from "@danaco-code-cli/engine/agents/context-api.ts";
import type { AgentCompletion, AgentLauncher } from "@danaco-code-cli/engine/agents/shared-types.ts";

/** Skrzynka z zegarem rosnącym o jedną jednostkę przy każdym odczycie, aby czasy w testach były przewidywalne. */
function mailbox(): MemoryMailbox {
  let tick = 1000;
  return new MemoryMailbox({ now: () => (tick += 1) });
}

test("the mailbox stores messages per target and poll returns only the unacknowledged ones in order", () => {
  const box = mailbox();
  const first = box.post({ from: "main", to: "3", text: "a", direction: "main-to-agent" });
  const second = box.post({ from: "main", to: "3", text: "b", direction: "main-to-agent" });
  box.post({ from: "main", to: "4", text: "c", direction: "main-to-agent" });
  expect(box.poll("3").map((item) => item.text)).toEqual(["a", "b"]);
  expect(box.pending("3")).toBe(2);
  box.ack("3", first.id);
  expect(box.poll("3").map((item) => item.text)).toEqual(["b"]);
  expect(box.pending("3")).toBe(1);
  box.ack("3", second.id);
  expect(box.pending("3")).toBe(0);
  expect(box.pending("4")).toBe(1);
});

test("append keeps an existing kind and defaults to message, and an unknown ack is harmless", () => {
  const box = mailbox();
  box.append({ id: "x1", from: "a", to: "b", text: "plain", ts: 1, direction: "agent-to-agent" });
  const stored = box.envelopes("b")[0] as InboxEnvelope;
  expect(stored.kind).toBe("message");
  box.ack("b", "does-not-exist");
  expect(box.pending("b")).toBe(1);
});

test("an acknowledgement applies only to the addressed target when identifiers collide", () => {
  const box = mailbox();
  box.append({ id: "same", from: "a", to: "b", text: "for b", ts: 1, direction: "agent-to-agent" });
  box.append({ id: "same", from: "a", to: "c", text: "for c", ts: 2, direction: "agent-to-agent" });
  box.ack("b", "same");
  expect(box.pending("b")).toBe(0);
  expect(box.pending("c")).toBe(1);
});

test("pollOnce acknowledges handled messages and leaves rejected ones pending", () => {
  const box = mailbox();
  box.post({ from: "main", to: "3", text: "keep", direction: "main-to-agent" });
  box.post({ from: "main", to: "3", text: "skip", direction: "main-to-agent" });
  const seen: string[] = [];
  const acked = pollOnce(box, "3", (message) => { seen.push(message.text); return message.text !== "skip"; });
  expect(seen).toEqual(["keep", "skip"]);
  expect(acked).toBe(1);
  expect(box.pending("3")).toBe(1);
});

test("the poller starts once, polls on tick and stops cleanly with injected timers", () => {
  const box = mailbox();
  box.post({ from: "main", to: "3", text: "hi", direction: "main-to-agent" });
  const holder: { fn: (() => void) | null } = { fn: null };
  const timers = { setInterval: (fn: () => void): unknown => { holder.fn = fn; return 7; }, clearInterval: (token: unknown): void => { expect(token).toBe(7); } };
  const received: string[] = [];
  const poller = createPoller(box, "3", (message) => { received.push(message.text); }, 50, timers);
  poller.start();
  poller.start();
  expect(poller.running()).toBe(true);
  expect(holder.fn).not.toBeNull();
  holder.fn?.();
  expect(received).toEqual(["hi"]);
  poller.stop();
  expect(poller.running()).toBe(false);
  poller.stop();
});

test("the shutdown protocol routes a request to the lead and the lead can accept or reject it", () => {
  const box = mailbox();
  const request = requestShutdown(box, "worker-1", "work done");
  expect(request.to).toBe(TEAM_LEAD);
  expect(request.kind).toBe("shutdown-request");
  expect(box.poll(TEAM_LEAD).length).toBe(1);
  const reject = respondShutdown(box, request, false, "not yet");
  expect(reject.kind).toBe("shutdown-reject");
  expect(reject.to).toBe("worker-1");
  const accept = respondShutdown(box, { ...request, from: "worker-2" }, true, "ok");
  expect(accept.kind).toBe("shutdown-accept");
  expect(accept.to).toBe("worker-2");
});

test("the plan-approval protocol routes to the lead and the lead approves or rejects", () => {
  const box = mailbox();
  const request = requestPlanApproval(box, "worker-1", "the plan");
  expect(request.kind).toBe("plan-approval-request");
  expect(respondPlanApproval(box, request, true, "go").kind).toBe("plan-approved");
  expect(respondPlanApproval(box, request, false, "revise").kind).toBe("plan-rejected");
});

test("protocol responses reject a message of the wrong kind and senders user and system are blocked", () => {
  const box = mailbox();
  const plain = box.post({ from: "a", to: TEAM_LEAD, text: "x", direction: "agent-to-lead" });
  expect(() => respondShutdown(box, plain, true, "x")).toThrow("shutdown-request");
  expect(() => respondPlanApproval(box, plain, true, "x")).toThrow("plan-approval-request");
  expect(() => assertSender("user")).toThrow("cannot send");
  expect(() => assertSender("system")).toThrow("cannot send");
  expect(() => requestShutdown(box, "system", "x")).toThrow("cannot send");
  expect(assertSender("worker-1")).toBeUndefined();
});

test("reserved names are recognised", () => {
  expect(isReservedName("main")).toBe(true);
  expect(isReservedName("team-lead")).toBe(true);
  expect(isReservedName("worker-1")).toBe(false);
});

/** Pełne rozliczenie zerowe do wyniku kontekstu. */
function completion(id: string): AgentCompletion {
  return {
    status: "completed",
    childKind: "agent",
    text: "done " + id,
    accounting: {
      spent: { tokens: 0, costUsd: 0, toolCalls: 0, wallclockSeconds: 0 },
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, thinkingTokens: 0 },
      toolStats: [],
    },
    canContinueAgent: false,
  };
}

/** Launcher i czytnik stanu zbierające wywołania na potrzeby asercji. */
function contextFakes(): { launcher: AgentLauncher; reader: ContextReader; delivered: Array<[string, string]>; released: string[]; forks: boolean[] } {
  let counter = 0;
  const delivered: Array<[string, string]> = [];
  const released: string[] = [];
  const forks: boolean[] = [];
  const launcher: AgentLauncher = {
    launchBackground: async (spec) => { forks.push(spec.launchMode === "fork"); counter += 1; return { agentId: "ctx-" + String(counter), number: counter }; },
    runSynchronous: async () => { throw new Error("not used"); },
  };
  const reader: ContextReader = {
    status: () => "stepping",
    tail: async (id, lines) => "tail:" + id + ":" + String(lines),
    result: async (id) => completion(id),
    deliver: async (id, text) => { delivered.push([id, text]); },
    release: async (id) => { released.push(id); },
  };
  return { launcher, reader, delivered, released, forks };
}

test("the context api spawns, lists, logs, tails, reads results and releases contexts", async () => {
  const fakes = contextFakes();
  const api = createContextApi(fakes.launcher, fakes.reader, { defaultRole: "executor" });
  const handle = await api.spawnContext({ name: "alpha", role: "researcher", initialPrompt: "study" });
  expect(handle.name).toBe("alpha");
  expect(handle.status).toBe("stepping");
  await handle.log("note");
  expect(fakes.delivered[0]).toEqual(["ctx-1", "note"]);
  expect(await handle.tail(5)).toBe("tail:ctx-1:5");
  expect((await handle.result()).text).toBe("done ctx-1");
  await api.spawnContext({ name: "beta", role: "", initialPrompt: "build", fork: true });
  expect(fakes.forks).toEqual([false, true]);
  expect((await api.listContexts()).map((item) => item.name)).toEqual(["alpha", "beta"]);
  await api.releaseContext("alpha");
  const afterRelease = (await api.listContexts()).find((item) => item.name === "alpha");
  expect(afterRelease?.status).toBe("released");
  await api.releaseContext("alpha");
  expect(fakes.released).toEqual(["ctx-1"]);
});

test("the context api rejects a duplicate name and an unknown release", async () => {
  const fakes = contextFakes();
  const api = createContextApi(fakes.launcher, fakes.reader);
  await api.spawnContext({ name: "alpha", role: "executor", initialPrompt: "go" });
  await expect(api.spawnContext({ name: "alpha", role: "executor", initialPrompt: "again" })).rejects.toThrow("already exists");
  await expect(api.releaseContext("ghost")).rejects.toThrow("no context");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
