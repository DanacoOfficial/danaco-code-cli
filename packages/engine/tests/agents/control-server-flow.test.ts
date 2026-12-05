// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/agents/control-server-flow.test.ts
// Responsibility:   Testy przepływów serwera sterującego: żądanie reply, bramki attach i czekanie na potwierdzenie.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { attachGate, awaitAck, replyOp } from "@danaco-code-cli/engine/agents/control-server.ts";
import type {
  AckDeps,
  HandleRecord,
  ReplyPorts,
  ServerContext,
  WorkerHandle,
} from "@danaco-code-cli/engine/agents/control-server.ts";
import type { Dispatch } from "@danaco-code-cli/engine/agents/daemon-protocol.ts";

const SHORT = "0123abcd";
const LIMITS = { maxWaitMs: 30000, pollMs: 25 };

function dispatch(patch: Partial<Dispatch> = {}): Dispatch {
  return {
    proto: 1,
    short: SHORT,
    sessionId: "0123abcd-session",
    createdAt: 1,
    source: "fleet",
    cwd: "/work",
    launch: { mode: "prompt", args: [] },
    env: {},
    isolation: "none",
    respawnFlags: [],
    ...patch,
  };
}

function handle(
  patch: Partial<WorkerHandle> = {},
  record: Partial<HandleRecord> = {},
): WorkerHandle {
  return {
    record: { short: SHORT, pid: 4242, tempo: "active", state: "running", ...record },
    dispatch: dispatch(),
    via: "warm",
    isKilling: false,
    isRetiring: false,
    isBooting: false,
    isUpgrading: false,
    isUnverified: false,
    isSpawnPending: false,
    isReplyQueueOnly: false,
    attachers: new Map(),
    kill: () => {},
    respawnIfIdleStale: async () => ({}),
    resize: () => {},
    reply: async () => true,
    failIfHostExited: async () => false,
    tail: () => [],
    ...patch,
  };
}

function context(patch: Partial<ServerContext> = {}): ServerContext {
  return {
    handles: new Map(),
    stallRespawnPending: new Set(),
    settledDispatches: new Map(),
    version: "1.1.0",
    serviceName: "daemon",
    ready: () => true,
    keyMatches: (auth) => auth === "key",
    evictFromRoster: () => {},
    holdsCredential: async () => true,
    ...patch,
  };
}

const ports: ReplyPorts = {
  inputKind: (text) => (text.startsWith("!") ? "bash" : "prompt"),
  readState: async () => null,
};

function reply(patch: Record<string, unknown> = {}) {
  return { proto: 1, op: "reply" as const, short: SHORT, text: "continue", auth: "key", ...patch };
}

function attach(patch: Record<string, unknown> = {}) {
  return { proto: 1, op: "attach" as const, short: SHORT, cols: 80, rows: 24, ...patch };
}

function withHandle(worker: WorkerHandle, patch: Partial<ServerContext> = {}): ServerContext {
  const server = context(patch);
  server.handles.set(SHORT, worker);
  return server;
}

function ackDeps(): AckDeps & { time: number } {
  const deps = {
    time: 0,
    now: (): number => deps.time,
    sleep: async (ms: number): Promise<void> => {
      deps.time += ms;
    },
    destroyed: (): boolean => false,
  };
  return deps;
}

test("reply names a missing control key and a mismatched control key differently", async () => {
  const missing = await replyOp(reply({ auth: undefined }), context(), ports);
  expect(missing.code).toBe("EAUTH");
  expect(String(missing.error)).toContain("didn't present the daemon control key");
  const wrong = await replyOp(reply({ auth: "other" }), context(), ports);
  expect(String(wrong.error)).toContain("doesn't match");
});

test("reply is refused with ERESPAWNING while a stall respawn is pending", async () => {
  const server = context();
  server.stallRespawnPending.add(SHORT);
  const response = await replyOp(reply(), server, ports);
  expect(response.code).toBe("ERESPAWNING");
  expect(response.error).toBe("worker stalled — restarting it; retry reply");
});

test("reply is refused with ENOJOB for a missing, retiring, killed or finished job", async () => {
  expect((await replyOp(reply(), context(), ports)).code).toBe("ENOJOB");
  const retiring = withHandle(handle({ isRetiring: true }));
  expect((await replyOp(reply(), retiring, ports)).code).toBe("ENOJOB");
  const finished = withHandle(handle({}, { outcome: "done" }));
  expect((await replyOp(reply(), finished, ports)).code).toBe("ENOJOB");
});

test("reply is refused with ERESPAWNING while the job restarts on the updated build", async () => {
  const response = await replyOp(reply(), withHandle(handle({ isUpgrading: true })), ports);
  expect(response.code).toBe("ERESPAWNING");
  expect(response.error).toBe("job is restarting on the updated Danaco Code; retry reply");
});

test("reply for the next turn is refused with ESKEW when the worker build differs", async () => {
  const server = withHandle(handle({}, { cliVersion: "1.0.0" }));
  expect((await replyOp(reply({ nextTurn: true }), server, ports)).code).toBe("ESKEW");
  expect((await replyOp(reply(), server, ports)).ok).toBe(true);
});

test("an accepted reply is passed to the worker with the next-turn flag", async () => {
  const seen: boolean[] = [];
  const worker = handle(
    {
      reply: async (_text, options) => {
        seen.push(options.nextTurn);
        return true;
      },
    },
    { cliVersion: "1.1.0" },
  );
  const response = await replyOp(reply({ nextTurn: true }), withHandle(worker), ports);
  expect(response).toEqual({ ok: true, op: "reply" });
  expect(seen).toEqual([true]);
});

test("an unaccepted reply to a booting session is refused with ERESPAWNING", async () => {
  const worker = handle({ reply: async () => false, isBooting: true });
  const response = await replyOp(reply(), withHandle(worker), ports);
  expect(response.code).toBe("ERESPAWNING");
  expect(response.error).toBe("the session is still starting");
});

test("an unaccepted reply that cannot be queued as a prompt is refused with ENOREPLY", async () => {
  const worker = handle({ reply: async () => false, isSpawnPending: true, isReplyQueueOnly: true });
  const slash = await replyOp(reply({ text: "/compact" }), withHandle(worker), ports);
  expect(slash.code).toBe("ENOREPLY");
  const bash = await replyOp(reply({ text: "!ls" }), withHandle(worker), ports);
  expect(bash.code).toBe("ENOREPLY");
  const plain = await replyOp(reply(), withHandle(worker), ports);
  expect(plain.code).toBe("ERESPAWNING");
});

test("an unaccepted reply to a job blocked on questions is refused with ENOREPLY", async () => {
  const worker = handle({ reply: async () => false, isSpawnPending: true, isReplyQueueOnly: true });
  const blocked: ReplyPorts = {
    inputKind: () => "prompt",
    readState: async () => ({ tempo: "blocked", questions: 2 }),
  };
  expect((await replyOp(reply(), withHandle(worker), blocked)).code).toBe("ENOREPLY");
});

test("an unaccepted reply with no saved state is ENOREPLY only for a spare worker", async () => {
  const absent: ReplyPorts = { inputKind: () => "prompt", readState: async () => "absent" };
  const base = { reply: async () => false, isSpawnPending: true, isReplyQueueOnly: true };
  const spare = handle({ ...base, dispatch: dispatch({ source: "spare" }) });
  expect((await replyOp(reply(), withHandle(spare), absent)).code).toBe("ENOREPLY");
  const fleet = handle(base);
  expect((await replyOp(reply(), withHandle(fleet), absent)).code).toBe("ERESPAWNING");
});

test("an unaccepted reply to a running non-interactive job is refused with ENOREPLY", async () => {
  const worker = handle({ reply: async () => false });
  const response = await replyOp(reply(), withHandle(worker), ports);
  expect(response.code).toBe("ENOREPLY");
  expect(String(response.error)).toContain("isn't accepting replies");
});

test("attach admits a legacy client without a key and refuses a wrong key with EAUTH", async () => {
  const server = withHandle(handle());
  expect((await attachGate(attach(), server)).kind).toBe("proceed");
  const wrong = await attachGate(attach({ auth: "other" }), server);
  if (wrong.kind !== "refuse") throw new Error("expected a refusal");
  expect(wrong.response.code).toBe("EAUTH");
});

test("attach is refused with ERESPAWNING while a stall respawn is pending", async () => {
  const server = context();
  server.stallRespawnPending.add(SHORT);
  const gate = await attachGate(attach(), server);
  if (gate.kind !== "refuse") throw new Error("expected a refusal");
  expect(gate.response.error).toBe("worker stalled — restarting it; retry attach");
});

test("attach is refused with ENOJOB for a missing, killed or finished non-exec job", async () => {
  const missing = await attachGate(attach(), context());
  if (missing.kind !== "refuse") throw new Error("expected a refusal");
  expect(missing.response.code).toBe("ENOJOB");
  const killing = await attachGate(attach(), withHandle(handle({ isKilling: true })));
  if (killing.kind !== "refuse") throw new Error("expected a refusal");
  expect(killing.response.code).toBe("ENOJOB");
  const finished = await attachGate(attach(), withHandle(handle({}, { outcome: "done" })));
  expect(finished.kind).toBe("refuse");
});

test("attach proceeds for a finished exec job so its output can still be read", async () => {
  const exec = dispatch({ launch: { mode: "exec", cmd: "make", args: [] } });
  const worker = handle({ dispatch: exec }, { outcome: "done" });
  expect((await attachGate(attach(), withHandle(worker))).kind).toBe("proceed");
});

test("attach is refused in order for unverified, retiring, legacy and upgrading jobs", async () => {
  const all = { isUnverified: true, isRetiring: true, isUpgrading: true };
  const unverified = await attachGate(attach(), withHandle(handle(all, { legacy: true })));
  if (unverified.kind !== "refuse") throw new Error("expected a refusal");
  expect(unverified.response.code).toBe("EUNVERIFIED");
  const retiring = handle({ isRetiring: true, isUpgrading: true }, { legacy: true });
  const second = await attachGate(attach(), withHandle(retiring));
  if (second.kind !== "refuse") throw new Error("expected a refusal");
  expect(second.response.error).toBe("job is retiring; retry attach");
  const old = handle({ isUpgrading: true }, { legacy: true });
  const legacy = await attachGate(attach(), withHandle(old));
  expect(legacy.kind).toBe("legacy");
  const upgrading = await attachGate(attach(), withHandle(handle({ isUpgrading: true })));
  if (upgrading.kind !== "refuse") throw new Error("expected a refusal");
  const expected = "job is restarting on the updated Danaco Code; retry attach";
  expect(upgrading.response.error).toBe(expected);
});

test("attach is refused with EHOSTDEAD when the terminal host process died", async () => {
  const session = handle({ failIfHostExited: async () => true });
  const first = await attachGate(attach(), withHandle(session));
  if (first.kind !== "refuse") throw new Error("expected a refusal");
  expect(first.response.code).toBe("EHOSTDEAD");
  expect(String(first.response.error)).toContain("This session's terminal host process died");
  const exec = dispatch({ launch: { mode: "exec", cmd: "make", args: [] } });
  const command = handle({ dispatch: exec, failIfHostExited: async () => true });
  const second = await attachGate(attach(), withHandle(command));
  if (second.kind !== "refuse") throw new Error("expected a refusal");
  expect(String(second.response.error)).toContain("This command's terminal host process died");
});

test("attach is refused with ENOJOB when the handle changed during the host check", async () => {
  const server = context();
  const worker = handle({
    failIfHostExited: async () => {
      server.handles.set(SHORT, handle());
      return false;
    },
  });
  server.handles.set(SHORT, worker);
  const gate = await attachGate(attach(), server);
  if (gate.kind !== "refuse") throw new Error("expected a refusal");
  expect(gate.response.code).toBe("ENOJOB");
});

test("an attach reply is stale only when the worker build is known and differs", async () => {
  const older = await attachGate(attach(), withHandle(handle({}, { cliVersion: "1.0.0" })));
  if (older.kind !== "proceed") throw new Error("expected to proceed");
  expect(older.opening.stale).toBe(true);
  expect(older.opening.workerCliVersion).toBe("1.0.0");
  const unknown = await attachGate(attach(), withHandle(handle()));
  if (unknown.kind !== "proceed") throw new Error("expected to proceed");
  expect(unknown.opening.stale).toBe(false);
  const same = await attachGate(attach(), withHandle(handle({}, { cliVersion: "1.1.0" })));
  if (same.kind !== "proceed") throw new Error("expected to proceed");
  expect(same.opening.stale).toBe(false);
});

test("an acknowledgement is answered from the settled memory when the nonce matches", async () => {
  const refused = context();
  refused.settledDispatches.set(SHORT, { nonce: "aaaaaaaa", refusal: "cwd is gone" });
  const first = await awaitAck(refused, "dispatch", SHORT, "aaaaaaaa", 500, LIMITS, ackDeps());
  expect(first).toEqual({ ok: false, error: "cwd is gone", code: "ECWDGONE" });
  const cold = context();
  cold.settledDispatches.set(SHORT, { nonce: "aaaaaaaa" });
  const second = await awaitAck(cold, "dispatch", SHORT, "aaaaaaaa", 500, LIMITS, ackDeps());
  expect(second).toEqual({
    ok: true,
    op: "dispatch",
    short: SHORT,
    pid: 0,
    messagingSock: "",
    via: "cold",
  });
});

test("an acknowledgement is answered as soon as a handle with the same nonce exists", async () => {
  const server = withHandle(handle({}, { nonce: "aaaaaaaa", messagingSock: "/sock" }));
  const response = await awaitAck(server, "await-ack", SHORT, "aaaaaaaa", 500, LIMITS, ackDeps());
  expect(response).toEqual({
    ok: true,
    op: "await-ack",
    short: SHORT,
    pid: 4242,
    messagingSock: "/sock",
    via: "warm",
  });
  const anyNonce = await awaitAck(server, "await-ack", SHORT, undefined, 500, LIMITS, ackDeps());
  expect(anyNonce?.ok).toBe(true);
});

test("an acknowledgement with no worker at all times out with ETIMEOUT", async () => {
  const deps = ackDeps();
  const response = await awaitAck(context(), "dispatch", SHORT, "aaaaaaaa", 100, LIMITS, deps);
  expect(response?.code).toBe("ETIMEOUT");
  expect(response?.error).toBe("daemon didn't acknowledge in time — retry");
  expect(deps.time).toBe(100);
});

test("an acknowledgement is capped at the maximum wait whatever the timeout", async () => {
  const deps = ackDeps();
  await awaitAck(context(), "dispatch", SHORT, "aaaaaaaa", 999999, LIMITS, deps);
  expect(deps.time).toBe(30000);
});

test("a live handle from a previous dispatch is acknowledged at the deadline", async () => {
  const server = withHandle(handle({}, { nonce: "bbbbbbbb" }));
  const deps = ackDeps();
  const response = await awaitAck(server, "dispatch", SHORT, "aaaaaaaa", 100, LIMITS, deps);
  expect(response?.ok).toBe(true);
  expect(response?.pid).toBe(4242);
  expect(deps.time).toBe(100);
});

test("a dying handle from a previous dispatch extends the wait once, then ESTALE", async () => {
  const server = withHandle(handle({ isKilling: true }, { nonce: "bbbbbbbb" }));
  const deps = ackDeps();
  const response = await awaitAck(server, "dispatch", SHORT, "aaaaaaaa", 100, LIMITS, deps);
  expect(response?.code).toBe("ESTALE");
  expect(deps.time).toBe(200);
});

test("an acknowledgement stops waiting once the dispatch reported a final result", async () => {
  const deps = ackDeps();
  const dropped = Promise.resolve("dropped");
  const response = await awaitAck(
    context(),
    "dispatch",
    SHORT,
    "aaaaaaaa",
    10000,
    LIMITS,
    deps,
    dropped,
  );
  expect(response?.code).toBe("ETIMEOUT");
  expect(deps.time).toBeLessThan(10000);
});

test("an acknowledgement returns nothing when the client socket was destroyed", async () => {
  const deps = { ...ackDeps(), destroyed: (): boolean => true };
  const response = await awaitAck(context(), "dispatch", SHORT, "aaaaaaaa", 100, LIMITS, deps);
  expect(response).toBeUndefined();
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
