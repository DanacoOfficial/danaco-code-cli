// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/agents/control-server.test.ts
// Responsibility:   Testy serwera sterującego demona: ramka żądania, bramki, klucz sterujący i żądania dotyczące procesów roboczych.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import {
  REPLY_ON_RESUME,
  attachStallThresholdMs,
  controlKeyMatches,
  dispatchAuthRefusal,
  earlyOp,
  gateOp,
  handleOp,
  isLiveHandle,
  noteSettledDispatch,
  oversizeRequest,
  parseRequestLine,
  respawnDispatch,
  resumeFlags,
  stallActionable,
  stallDecision,
  subscribeOpening,
} from "@danaco-code-cli/engine/agents/control-server.ts";
import type {
  EarlyHooks,
  HandleRecord,
  ServerContext,
  WorkerHandle,
} from "@danaco-code-cli/engine/agents/control-server.ts";
import type { Dispatch } from "@danaco-code-cli/engine/agents/daemon-protocol.ts";
import type { Clock } from "@danaco-code-cli/shared/index.ts";

const SHORT = "0123abcd";
const MAX_CELLS = 10000;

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
): WorkerHandle & { calls: string[] } {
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
    respawnIfIdleStale: async () => ({ respawned: true }),
    resize: (cols, rows) => {
      calls.push("resize:" + cols + "x" + rows);
    },
    reply: async () => true,
    failIfHostExited: async () => false,
    tail: (lines) => ["tail:" + lines],
    calls,
    ...patch,
  };
}

function context(patch: Partial<ServerContext> = {}): ServerContext & { evicted: string[] } {
  const evicted: string[] = [];
  return {
    handles: new Map(),
    stallRespawnPending: new Set(),
    settledDispatches: new Map(),
    version: "1.1.0",
    serviceName: "daemon",
    ready: () => true,
    keyMatches: (auth) => auth === "key",
    evictFromRoster: (short) => {
      evicted.push(short);
    },
    holdsCredential: async () => true,
    evicted,
    ...patch,
  };
}

function hooks(patch: Partial<EarlyHooks> = {}): EarlyHooks & { reapCalls: boolean[] } {
  const reapCalls: boolean[] = [];
  return {
    onNudge: async () => ({ restarting: false, upgradePending: true }),
    onYield: () => true,
    onShutdown: (reap) => {
      reapCalls.push(reap);
      return 3;
    },
    listLeases: () => [{ label: "cli", cwd: "/w", pid: 9 }],
    processWrapper: "",
    carriedPromptsFormat: 1,
    signInPinFormat: 1,
    reapCalls,
    ...patch,
  };
}

test("a request line that is not a JSON object is answered with bad json and EUNKNOWN", () => {
  const broken = parseRequestLine("{nope");
  expect(broken.ok).toBe(false);
  const expected = { ok: false, error: "bad json", code: "EUNKNOWN" };
  if (broken.ok) throw new Error("expected a failure");
  expect(broken.response).toEqual(expected);
  expect(parseRequestLine("7").ok).toBe(false);
  expect(parseRequestLine("null").ok).toBe(false);
  expect(parseRequestLine('{"op":"ping"}').ok).toBe(true);
});

test("a request longer than the limit without a newline is refused with ETOOLARGE", () => {
  expect(oversizeRequest(1048576, 1048576)).toBeUndefined();
  const refused = oversizeRequest(1048577, 1048576);
  expect(refused?.code).toBe("ETOOLARGE");
  expect(String(refused?.error)).toContain("1MB");
});

test("the control key matches only an equal non-empty string of the same length", () => {
  expect(controlKeyMatches("secret", "secret")).toBe(true);
  expect(controlKeyMatches("secreT", "secret")).toBe(false);
  expect(controlKeyMatches("secret-longer", "secret")).toBe(false);
  expect(controlKeyMatches("", "secret")).toBe(false);
  expect(controlKeyMatches(undefined, "secret")).toBe(false);
  expect(controlKeyMatches("secret", undefined)).toBe(false);
});

test("ping is answered before the gates with the version and protocol", async () => {
  const result = await earlyOp({ op: "ping", proto: 99 }, context({ ready: () => false }), hooks());
  expect(result.kind).toBe("response");
  if (result.kind !== "response") return;
  expect(result.response).toEqual({
    ok: true,
    op: "ping",
    version: "1.1.0",
    proto: 1,
    carriedPromptsFormat: 1,
    signInPinFormat: 1,
  });
});

test("nudge reports restarting, upgradePending, the version and the process wrapper", async () => {
  const result = await earlyOp({ op: "nudge" }, context(), hooks({ processWrapper: "wrap" }));
  if (result.kind !== "response") throw new Error("expected a response");
  expect(result.response.restarting).toBe(false);
  expect(result.response.upgradePending).toBe(true);
  expect(result.response.processWrapper).toBe("wrap");
});

test("shutdown reaps workers unless reapWorkers is explicitly false", async () => {
  const defaults = hooks();
  const first = await earlyOp({ op: "shutdown" }, context(), defaults);
  expect(defaults.reapCalls).toEqual([true]);
  if (first.kind !== "response") throw new Error("expected a response");
  expect(first.response.reaped).toBe(3);
  const explicit = hooks();
  await earlyOp({ op: "shutdown", reapWorkers: false }, context(), explicit);
  expect(explicit.reapCalls).toEqual([false]);
});

test("a lease registers a parsed client and registers null for a malformed client", async () => {
  const client = { label: "cli", cwd: "/w", pid: 9 };
  const good = await earlyOp({ op: "lease", client }, context(), hooks());
  if (good.kind !== "lease") throw new Error("expected a lease");
  expect(good.client).toEqual(client);
  const bad = await earlyOp({ op: "lease", client: 5 }, context(), hooks());
  if (bad.kind !== "lease") throw new Error("expected a lease");
  expect(bad.client).toBeNull();
});

test("yield and leases are answered early and every other op is left to the gates", async () => {
  const yielded = await earlyOp({ op: "yield" }, context(), hooks());
  if (yielded.kind !== "response") throw new Error("expected a response");
  expect(yielded.response.yielding).toBe(true);
  const leases = await earlyOp({ op: "leases" }, context(), hooks());
  if (leases.kind !== "response") throw new Error("expected a response");
  expect(leases.response.clients).toHaveLength(1);
  expect((await earlyOp({ op: "kill" }, context(), hooks())).kind).toBe("none");
});

test("a daemon that is not ready refuses the remaining ops with ESTARTING", () => {
  const gate = gateOp({ proto: 1, op: "list" }, context({ ready: () => false }), MAX_CELLS);
  if (gate.ok) throw new Error("expected a refusal");
  expect(gate.response.code).toBe("ESTARTING");
  expect(gate.response.error).toBe("daemon starting (adoption in progress)");
});

test("an unsupported protocol is refused with EPROTO and the server protocol and version", () => {
  const gate = gateOp({ proto: 2, op: "list" }, context(), MAX_CELLS);
  if (gate.ok) throw new Error("expected a refusal");
  expect(gate.response.code).toBe("EPROTO");
  expect(gate.response.serverProto).toBe(1);
  expect(gate.response.serverVersion).toBe("1.1.0");
  const missing = gateOp({ op: "list" }, context(), MAX_CELLS);
  if (missing.ok) throw new Error("expected a refusal");
  expect(missing.response.code).toBe("EPROTO");
});

test("a request that fails validation is refused as a malformed request with EUNKNOWN", () => {
  const gate = gateOp({ proto: 1, op: "kill" }, context(), MAX_CELLS);
  if (gate.ok) throw new Error("expected a refusal");
  expect(gate.response.code).toBe("EUNKNOWN");
  expect(String(gate.response.error).startsWith("malformed request: ")).toBe(true);
  expect(gateOp({ proto: 1, op: "list" }, context(), MAX_CELLS).ok).toBe(true);
});

test("a handle is live only without an outcome and while not retiring or being killed", () => {
  expect(isLiveHandle(handle())).toBe(true);
  expect(isLiveHandle(handle({}, { outcome: "done" }))).toBe(false);
  expect(isLiveHandle(handle({ isRetiring: true }))).toBe(false);
  expect(isLiveHandle(handle({ isKilling: true }))).toBe(false);
});

test("list marks a job that is being killed or retired as dying", async () => {
  const server = context();
  server.handles.set("aaaaaaaa", handle({}, { short: "aaaaaaaa" }));
  server.handles.set("bbbbbbbb", handle({ isKilling: true }, { short: "bbbbbbbb" }));
  const response = await handleOp({ proto: 1, op: "list" }, server);
  const jobs = response?.jobs as Record<string, unknown>[];
  expect(jobs[0]?.dying).toBeUndefined();
  expect(jobs[1]?.dying).toBe(true);
});

test("check-credential and permission-response need the control key", async () => {
  const server = context();
  const check = await handleOp({ proto: 1, op: "check-credential", pin: "p" }, server);
  expect(check?.code).toBe("EAUTH");
  const held = await handleOp({ proto: 1, op: "check-credential", pin: "p", auth: "key" }, server);
  expect(held).toEqual({ ok: true, op: "check-credential", held: true });
  const base = { proto: 1, op: "permission-response" as const, short: SHORT, requestId: "r" };
  expect((await handleOp({ ...base, allow: true }, server))?.code).toBe("EAUTH");
  expect((await handleOp({ ...base, allow: true, auth: "key" }, server))?.ok).toBe(true);
});

test("has reports alive, present and ready from the handle and a pending respawn", async () => {
  const server = context();
  const none = await handleOp({ proto: 1, op: "has", short: SHORT }, server);
  expect(none).toEqual({ ok: true, op: "has", alive: false, present: false, ready: false });
  server.stallRespawnPending.add(SHORT);
  const pending = await handleOp({ proto: 1, op: "has", short: SHORT }, server);
  expect(pending).toEqual({ ok: true, op: "has", alive: true, present: true, ready: false });
  server.stallRespawnPending.clear();
  server.handles.set(SHORT, handle({ isBooting: true }));
  const booting = await handleOp({ proto: 1, op: "has", short: SHORT }, server);
  expect(booting).toEqual({ ok: true, op: "has", alive: true, present: true, ready: false });
});

test("kill clears the pending respawn and evicts from the roster even with no job", async () => {
  const server = context();
  server.stallRespawnPending.add(SHORT);
  const response = await handleOp({ proto: 1, op: "kill", short: SHORT, evict: true }, server);
  expect(response?.code).toBe("ENOJOB");
  expect(server.stallRespawnPending.has(SHORT)).toBe(false);
  expect(server.evicted).toEqual([SHORT]);
});

test("kill signals SIGTERM with the reason killed by default and handoff when asked", async () => {
  const server = context();
  const worker = handle();
  server.handles.set(SHORT, worker);
  await handleOp({ proto: 1, op: "kill", short: SHORT }, server);
  await handleOp({ proto: 1, op: "kill", short: SHORT, signal: "SIGKILL", handoff: true }, server);
  expect(worker.calls).toEqual(["kill:SIGTERM:killed", "kill:SIGKILL:handoff"]);
});

test("kill only forgets an exec job that already has an outcome", async () => {
  const server = context();
  const exec = dispatch({ launch: { mode: "exec", cmd: "make", args: [] } });
  const worker = handle({ dispatch: exec }, { outcome: "done" });
  server.handles.set(SHORT, worker);
  const response = await handleOp({ proto: 1, op: "kill", short: SHORT }, server);
  expect(response).toEqual({ ok: true, op: "kill" });
  expect(server.handles.has(SHORT)).toBe(false);
  expect(worker.calls).toEqual([]);
});

test("respawn-stale is refused for a missing job and else returns the result", async () => {
  const server = context();
  const missing = await handleOp({ proto: 1, op: "respawn-stale", short: SHORT }, server);
  expect(missing?.code).toBe("ENOJOB");
  server.handles.set(SHORT, handle());
  const response = await handleOp({ proto: 1, op: "respawn-stale", short: SHORT }, server);
  expect(response).toEqual({ ok: true, op: "respawn-stale", respawned: true });
});

test("resize updates and repaints a known attacher and resizes the job otherwise", async () => {
  const server = context();
  const worker = handle();
  let repaints = 0;
  worker.attachers.set("a1", { cols: 1, rows: 1, repaint: () => repaints++ });
  worker.attachers.set("a2", { cols: 1, rows: 1 });
  server.handles.set(SHORT, worker);
  const base = { proto: 1, op: "resize" as const, short: SHORT, cols: 90, rows: 30 };
  await handleOp({ ...base, attachId: "a1" }, server);
  expect(worker.attachers.get("a1")?.cols).toBe(90);
  expect(repaints).toBe(1);
  expect(worker.calls).toEqual([]);
  await handleOp({ ...base, attachId: "unknown" }, server);
  expect(worker.calls).toEqual([]);
  await handleOp({ ...base, attachId: "a2" }, server);
  await handleOp(base, server);
  expect(worker.calls).toEqual(["resize:90x30", "resize:90x30"]);
});

test("resize is refused for a missing job and ensure-spare always succeeds", async () => {
  const server = context();
  const resize = { proto: 1, op: "resize" as const, short: SHORT, cols: 9, rows: 9 };
  expect((await handleOp(resize, server))?.code).toBe("ENOJOB");
  const spare = await handleOp({ proto: 1, op: "ensure-spare", cwd: "/w" }, server);
  expect(spare).toEqual({ ok: true, op: "ensure-spare" });
});

test("subscribe sends a snapshot with the default tail and ends at once for a finished job", () => {
  const server = context();
  const op = { proto: 1, op: "subscribe" as const, short: SHORT };
  const missing = subscribeOpening(op, server, 200);
  if (missing.ok) throw new Error("expected a refusal");
  expect(missing.response.code).toBe("ENOJOB");
  server.handles.set(SHORT, handle());
  const live = subscribeOpening(op, server, 200);
  if (!live.ok) throw new Error("expected an opening");
  expect(live.end).toBe(false);
  expect(live.frames).toHaveLength(1);
  expect(live.frames[0]?.streamTail).toEqual(["tail:200"]);
  expect(subscribeOpening({ ...op, tail: 5 }, server, 200)).toMatchObject({ ok: true });
  server.handles.set(SHORT, handle({}, { outcome: "failed" }));
  const finished = subscribeOpening(op, server, 200);
  if (!finished.ok) throw new Error("expected an opening");
  expect(finished.end).toBe(true);
  expect(finished.frames[1]).toEqual({ type: "settled", outcome: "failed" });
});

test("a respawn resumes a transcript with messages and adds the reply flag after activity", () => {
  const facts = {
    sessionId: "0123abcd-session",
    cwd: "/moved",
    hasMessages: true,
    transcriptPath: "/t.jsonl",
    respawnFlags: ["--model", "o1"],
    wasActive: true,
    countStall: true,
  };
  const next = respawnDispatch(dispatch({ attachStallRespawns: 1 }), facts);
  expect(next.source).toBe("respawn");
  expect(next.cwd).toBe("/moved");
  expect(next.attachStallRespawns).toBe(2);
  expect(next.launch).toEqual({
    mode: "resume",
    sessionId: "0123abcd-session",
    transcriptPath: "/t.jsonl",
    fork: false,
    flagArgs: ["--model", "o1", "--reply-on-resume"],
  });
});

test("a respawn without messages starts a prompt for a new session id or reuses the launch", () => {
  const facts = {
    sessionId: "other-session",
    cwd: "/work",
    hasMessages: false,
    transcriptPath: "",
    respawnFlags: ["--model", "o1"],
    wasActive: false,
    countStall: false,
  };
  const changed = respawnDispatch(dispatch(), facts);
  expect(changed.launch).toEqual({
    mode: "prompt",
    args: ["--session-id", "other-session", "--model", "o1"],
  });
  expect(changed.attachStallRespawns).toBeUndefined();
  const same = respawnDispatch(dispatch(), { ...facts, sessionId: "0123abcd-session" });
  expect(same.launch).toEqual({ mode: "prompt", args: [] });
});

test("resume flags gain the reply flag once after activity and lose it otherwise", () => {
  expect(resumeFlags(["--x"], true)).toEqual(["--x", "--reply-on-resume"]);
  expect(resumeFlags(["--reply-on-resume"], true)).toEqual(["--reply-on-resume"]);
  expect(resumeFlags(["--x", "--reply-on-resume"], false)).toEqual(["--x"]);
  expect(REPLY_ON_RESUME).toBe("--reply-on-resume");
});

test("an attach stall is acted on only past the threshold and for an eligible job", () => {
  expect(stallActionable(handle(), 4, 5)).toBe(false);
  expect(stallActionable(handle(), 5, 0)).toBe(false);
  expect(stallActionable(handle(), 5, 5)).toBe(true);
  expect(stallActionable(handle({ isBooting: true }), 5, 5)).toBe(false);
  expect(stallActionable(handle({ isRetiring: true }), 5, 5)).toBe(false);
  expect(stallActionable(handle({ heldOnSignIn: true }), 5, 5)).toBe(false);
  const exec = dispatch({ launch: { mode: "exec", cmd: "make", args: [] } });
  expect(stallActionable(handle({ dispatch: exec }), 5, 5)).toBe(false);
});

test("a stalled job is respawned twice and then given up on", () => {
  expect(stallDecision(handle(), 2)).toBe("respawn");
  const once = handle({ dispatch: dispatch({ attachStallRespawns: 1 }) });
  expect(stallDecision(once, 2)).toBe("respawn");
  const twice = handle({ dispatch: dispatch({ attachStallRespawns: 2 }) });
  expect(stallDecision(twice, 2)).toBe("give-up");
});

test("the attach stall threshold is disabled by zero and has a wrapping-dependent minimum", () => {
  expect(attachStallThresholdMs(0, true, 2000, 12000)).toBe(0);
  expect(attachStallThresholdMs(5000, false, 2000, 12000)).toBe(5000);
  expect(attachStallThresholdMs(5000, true, 2000, 12000)).toBe(12000);
  expect(attachStallThresholdMs(500, false, 2000, 12000)).toBe(2000);
});

test("a settled dispatch is forgotten after its time unless it was replaced", () => {
  const timers: (() => void)[] = [];
  const clock: Clock = {
    now: () => 0,
    monotonicNow: () => 0,
    setTimeout: (callback) => {
      timers.push(callback);
      return () => {};
    },
  };
  const server = context();
  noteSettledDispatch(server, SHORT, { nonce: "aaaaaaaa" }, 30000, clock);
  expect(server.settledDispatches.get(SHORT)?.nonce).toBe("aaaaaaaa");
  noteSettledDispatch(server, SHORT, { nonce: "bbbbbbbb", refusal: "gone" }, 30000, clock);
  timers[0]?.();
  expect(server.settledDispatches.get(SHORT)?.nonce).toBe("bbbbbbbb");
  timers[1]?.();
  expect(server.settledDispatches.has(SHORT)).toBe(false);
});

test("a dispatch from a client without the control key is refused with EAUTH", () => {
  const refused = dispatchAuthRefusal();
  expect(refused.code).toBe("EAUTH");
  expect(String(refused.error)).toContain("dispatch rejected");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
