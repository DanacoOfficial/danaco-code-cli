// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/agents/control-socket.test.ts
// Responsibility:   Testy gniazda sterującego na prawdziwym gnieździe lokalnym: ramka żądania, odpowiedzi, dzierżawa, subskrypcja, odrzucenie klienta i sprzątanie pliku gniazda.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import type { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startControlSocket } from "@danaco-code-cli/engine/agents/control-socket.ts";
import type { ControlSocket, SocketLimits, SocketPorts } from "@danaco-code-cli/engine/agents/control-socket.ts";
import type { HandleRecord, ServerContext, WorkerHandle } from "@danaco-code-cli/engine/agents/control-server.ts";
import type { Dispatch } from "@danaco-code-cli/engine/agents/daemon-protocol.ts";

const SHORT = "0123abcd";
const running: ControlSocket[] = [];
const directories: string[] = [];

afterEach(async () => {
  while (running.length > 0) await running.pop()?.close();
  while (directories.length > 0) rmSync(directories.pop() as string, { recursive: true, force: true });
});

function socketPath(): string {
  const directory = mkdtempSync(join(tmpdir(), "danaco-control-"));
  directories.push(directory);
  return join(directory, "control.sock");
}

function limits(patch: Partial<SocketLimits> = {}): SocketLimits {
  return {
    requestMaxBytes: 1048576,
    requestIdleMs: 30000,
    bindRetryMs: 1000,
    bindRetryStepMs: 10,
    attachReadyWaitMs: 50,
    subscribeTailLines: 200,
    maxCells: 10000,
    ack: { maxWaitMs: 200, pollMs: 5 },
    ...patch,
  };
}

function dispatch(): Dispatch {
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
  };
}

function handle(record: Partial<HandleRecord> = {}): WorkerHandle & { calls: string[] } {
  const calls: string[] = [];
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
    kill: (signal, reason) => {
      calls.push("kill:" + signal + ":" + (reason ?? ""));
    },
    respawnIfIdleStale: async () => ({ respawned: false, reason: "not-stale" }),
    resize: () => {},
    reply: async () => true,
    failIfHostExited: async () => false,
    tail: (lines) => ["line-" + lines],
    calls,
  };
}

interface Harness {
  ports: SocketPorts;
  context: ServerContext;
  leases: (unknown | null)[];
  subscribed: string[];
}

function harness(patch: Partial<ServerContext> = {}, rejection?: string): Harness {
  const leases: (unknown | null)[] = [];
  const subscribed: string[] = [];
  const context: ServerContext = {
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
  const ports: SocketPorts = {
    context,
    hooks: {
      onNudge: async () => ({ restarting: false, upgradePending: false }),
      onYield: () => false,
      onShutdown: () => 0,
      listLeases: () => [],
      processWrapper: "",
      carriedPromptsFormat: 1,
      signInPinFormat: 1,
    },
    reply: { inputKind: () => "prompt", readState: async () => null },
    whenReady: Promise.resolve(),
    peerRejection: () => rejection,
    onLease: (_socket, client) => {
      leases.push(client);
    },
    onDispatch: async () => "spawned",
    onLegacyAttach: async () => true,
    onAttach: (socket: Socket) => {
      socket.end();
    },
    onSubscribe: (_socket, worker) => {
      subscribed.push(worker.record.short);
    },
  };
  return { ports, context, leases, subscribed };
}

async function start(path: string, ports: SocketPorts, patch?: Partial<SocketLimits>) {
  const server = await startControlSocket(path, ports, limits(patch));
  running.push(server);
  return server;
}

function exchange(path: string, payload: string): Promise<Record<string, unknown>[]> {
  return new Promise((resolve, reject) => {
    const client = connect(path);
    let received = "";
    client.on("data", (chunk) => {
      received += chunk.toString("utf8");
    });
    client.on("error", reject);
    client.on("close", () => {
      const lines = received.split("\n").filter((line) => line.length > 0);
      resolve(lines.map((line) => JSON.parse(line) as Record<string, unknown>));
    });
    client.write(payload);
  });
}

function request(path: string, value: Record<string, unknown>) {
  return exchange(path, JSON.stringify(value) + "\n");
}

test("a ping over the socket is answered with the daemon version and protocol", async () => {
  const path = socketPath();
  await start(path, harness().ports);
  const [reply] = await request(path, { op: "ping" });
  expect(reply?.ok).toBe(true);
  expect(reply?.version).toBe("1.1.0");
  expect(reply?.proto).toBe(1);
});

test("a line that is not JSON is answered with bad json and the connection is closed", async () => {
  const path = socketPath();
  await start(path, harness().ports);
  const replies = await exchange(path, "{nope\n");
  expect(replies).toEqual([{ ok: false, error: "bad json", code: "EUNKNOWN" }]);
});

test("a daemon that is not ready answers ESTARTING but still answers ping", async () => {
  const path = socketPath();
  await start(path, harness({ ready: () => false }).ports);
  const [list] = await request(path, { proto: 1, op: "list" });
  expect(list?.code).toBe("ESTARTING");
  const [ping] = await request(path, { op: "ping" });
  expect(ping?.ok).toBe(true);
});

test("list and kill reach the worker handle through the socket", async () => {
  const path = socketPath();
  const setup = harness();
  const worker = handle();
  setup.context.handles.set(SHORT, worker);
  await start(path, setup.ports);
  const [list] = await request(path, { proto: 1, op: "list" });
  expect((list?.jobs as unknown[]).length).toBe(1);
  const [kill] = await request(path, { proto: 1, op: "kill", short: SHORT });
  expect(kill).toEqual({ ok: true, op: "kill" });
  expect(worker.calls).toEqual(["kill:SIGTERM:killed"]);
});

test("a request for a missing job is refused with ENOJOB over the socket", async () => {
  const path = socketPath();
  await start(path, harness().ports);
  const [reply] = await request(path, { proto: 1, op: "respawn-stale", short: SHORT });
  expect(reply?.code).toBe("ENOJOB");
});

test("a lease is acknowledged and the connection stays open until the client leaves", async () => {
  const path = socketPath();
  const setup = harness();
  const server = await start(path, setup.ports);
  const client = connect(path);
  const first = await new Promise<string>((resolve) => {
    client.once("data", (chunk) => resolve(chunk.toString("utf8")));
    const lease = { op: "lease", client: { label: "cli", cwd: "/w", pid: 7 } };
    client.write(JSON.stringify(lease) + "\n");
  });
  expect(JSON.parse(first)).toEqual({ ok: true, op: "lease" });
  expect(setup.leases).toEqual([{ label: "cli", cwd: "/w", pid: 7 }]);
  expect(server.connectionCount()).toBe(1);
  expect(client.destroyed).toBe(false);
  client.destroy();
});

test("a request longer than the limit without a newline is refused with ETOOLARGE", async () => {
  const path = socketPath();
  await start(path, harness().ports, { requestMaxBytes: 64 });
  const replies = await exchange(path, "x".repeat(200));
  expect(replies[0]?.code).toBe("ETOOLARGE");
});

test("subscribe to a finished job sends a snapshot and a settled frame, then ends", async () => {
  const path = socketPath();
  const setup = harness();
  setup.context.handles.set(SHORT, handle({ outcome: "done" }));
  await start(path, setup.ports);
  const frames = await request(path, { proto: 1, op: "subscribe", short: SHORT });
  expect(frames.map((frame) => frame.type)).toEqual(["snapshot", "settled"]);
  expect(frames[0]?.streamTail).toEqual(["line-200"]);
  expect(frames[1]?.outcome).toBe("done");
  expect(setup.subscribed).toEqual([]);
});

test("subscribe to a live job sends a snapshot and hands the stream over", async () => {
  const path = socketPath();
  const setup = harness();
  setup.context.handles.set(SHORT, handle());
  await start(path, setup.ports);
  const client = connect(path);
  const first = await new Promise<string>((resolve) => {
    client.once("data", (chunk) => resolve(chunk.toString("utf8")));
    client.write(JSON.stringify({ proto: 1, op: "subscribe", short: SHORT, tail: 3 }) + "\n");
  });
  const frame = JSON.parse(first.split("\n")[0] as string) as Record<string, unknown>;
  expect(frame.type).toBe("snapshot");
  expect(frame.streamTail).toEqual(["line-3"]);
  expect(setup.subscribed).toEqual([SHORT]);
  expect(setup.leases).toEqual([null]);
  client.destroy();
});

test("a client rejected by the peer check is answered with EPEERUID", async () => {
  const path = socketPath();
  await start(path, harness({}, "peer uid 1001 is not the daemon owner").ports);
  const [reply] = await request(path, { op: "ping" });
  expect(reply).toEqual({
    ok: false,
    code: "EPEERUID",
    error: "peer uid 1001 is not the daemon owner",
  });
});

test("a dispatch without the control key is refused with EAUTH over the socket", async () => {
  const path = socketPath();
  await start(path, harness().ports);
  const [reply] = await request(path, { proto: 1, op: "dispatch", d: dispatch(), timeoutMs: 100 });
  expect(reply?.code).toBe("EAUTH");
});

test("a dispatch with the key is acknowledged once the worker handle appears", async () => {
  const path = socketPath();
  const setup = harness();
  setup.ports.onDispatch = async (d) => {
    setup.context.handles.set(d.short, handle({ nonce: d.nonce ?? "" }));
    return "spawned";
  };
  await start(path, setup.ports);
  const d = { ...dispatch(), nonce: "aaaaaaaa" };
  const [reply] = await request(path, { proto: 1, op: "dispatch", d, timeoutMs: 100, auth: "key" });
  expect(reply?.ok).toBe(true);
  expect(reply?.pid).toBe(4242);
  expect(reply?.via).toBe("warm");
});

test("a leftover socket file is replaced on start and removed again on close", async () => {
  const path = socketPath();
  writeFileSync(path, "stale");
  const server = await startControlSocket(path, harness().ports, limits());
  const [reply] = await request(path, { op: "ping" });
  expect(reply?.ok).toBe(true);
  await server.close();
  expect(existsSync(path)).toBe(false);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
