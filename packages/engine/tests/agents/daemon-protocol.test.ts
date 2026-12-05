// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/agents/daemon-protocol.test.ts
// Responsibility:   Testy protokołu demona: odczyt żądań i zlecenia uruchomienia, dzierżawa oraz klasyfikacja błędów.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import {
  LEASE_CLOSING_REASONS,
  classifyDaemonError,
  formatDaemonError,
  hasErrorCode,
  parseDaemonOp,
  parseDispatch,
  parseLeaseClient,
} from "@danaco-code-cli/engine/agents/daemon-protocol.ts";

const MAX_CELLS = 10000;
const SHORT = "0123abcd";

function dispatch(patch: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    proto: 1,
    short: SHORT,
    sessionId: "0123abcd-session",
    createdAt: 1000,
    cwd: "/work",
    launch: { mode: "prompt", args: ["fix the build"] },
    ...patch,
  };
}

test("a dispatch defaults its source to fleet, its isolation to none and its flags to none", () => {
  const parsed = parseDispatch(dispatch(), MAX_CELLS);
  expect(parsed?.source).toBe("fleet");
  expect(parsed?.isolation).toBe("none");
  expect(parsed?.respawnFlags).toEqual([]);
  expect(parsed?.env).toEqual({});
});

test("a dispatch accepts the prompt, resume and exec launch modes", () => {
  const resume = { mode: "resume", sessionId: "s", fork: true, flagArgs: ["--model", "o1"] };
  expect(parseDispatch(dispatch({ launch: resume }), MAX_CELLS)?.launch.mode).toBe("resume");
  const exec = { mode: "exec", cmd: "make", args: ["test"] };
  expect(parseDispatch(dispatch({ launch: exec }), MAX_CELLS)?.launch.mode).toBe("exec");
});

test("a dispatch is rejected for a bad short id, an unknown launch mode or a bad isolation", () => {
  expect(parseDispatch(dispatch({ short: "XYZ" }), MAX_CELLS)).toBeUndefined();
  expect(parseDispatch(dispatch({ launch: { mode: "teleport" } }), MAX_CELLS)).toBeUndefined();
  expect(parseDispatch(dispatch({ isolation: "container" }), MAX_CELLS)).toBeUndefined();
  expect(parseDispatch(dispatch({ proto: 2 }), MAX_CELLS)).toBeUndefined();
});

test("a dispatch is rejected when its terminal size is outside one to the cell cap", () => {
  expect(parseDispatch(dispatch({ cols: 0 }), MAX_CELLS)).toBeUndefined();
  expect(parseDispatch(dispatch({ rows: MAX_CELLS + 1 }), MAX_CELLS)).toBeUndefined();
  expect(parseDispatch(dispatch({ cols: 120, rows: 40 }), MAX_CELLS)?.cols).toBe(120);
});

test("the daemon accepts every documented op with its required fields", () => {
  const ops: Record<string, unknown>[] = [
    { op: "ping" },
    { op: "nudge" },
    { op: "yield" },
    { op: "lease" },
    { op: "leases" },
    { op: "await-ack", short: SHORT, timeoutMs: 500 },
    { op: "dispatch", d: dispatch(), timeoutMs: 500 },
    { op: "list" },
    { op: "has", short: SHORT },
    { op: "check-credential", pin: "abc" },
    { op: "kill", short: SHORT },
    { op: "reply", short: SHORT, text: "continue" },
    { op: "subscribe", short: SHORT },
    { op: "attach", short: SHORT, cols: 80, rows: 24 },
    { op: "resize", short: SHORT, cols: 100, rows: 30 },
    { op: "ensure-spare", cwd: "/work" },
    { op: "permission-response", short: SHORT, requestId: "r1", allow: true },
    { op: "respawn-stale", short: SHORT },
    { op: "shutdown" },
  ];
  for (const op of ops) {
    expect(parseDaemonOp({ proto: 1, ...op }, MAX_CELLS).ok).toBe(true);
  }
  expect(ops.length).toBe(19);
});

test("the daemon rejects a request with no op, an unknown op or an unsupported protocol", () => {
  expect(parseDaemonOp({ proto: 1 }, MAX_CELLS).ok).toBe(false);
  expect(parseDaemonOp({ proto: 1, op: "teleport" }, MAX_CELLS).ok).toBe(false);
  expect(parseDaemonOp({ proto: 2, op: "ping" }, MAX_CELLS).ok).toBe(false);
});

test("the daemon rejects an op named like an inherited object property with daemon_op_unknown", () => {
  for (const name of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
    const parsed = parseDaemonOp({ proto: 1, op: name }, MAX_CELLS);
    if (parsed.ok) throw new Error("expected a rejection for " + name);
    expect(parsed.error.code).toBe("daemon_op_unknown");
  }
});

test("a kill op accepts only SIGTERM or SIGKILL as its signal", () => {
  const term = parseDaemonOp({ proto: 1, op: "kill", short: SHORT, signal: "SIGTERM" }, MAX_CELLS);
  expect(term.ok).toBe(true);
  const kill = parseDaemonOp({ proto: 1, op: "kill", short: SHORT, signal: "SIGKILL" }, MAX_CELLS);
  expect(kill.ok).toBe(true);
  const other = parseDaemonOp({ proto: 1, op: "kill", short: SHORT, signal: "SIGINT" }, MAX_CELLS);
  expect(other.ok).toBe(false);
});

test("an attach op requires integer cols and rows between one and the cell cap", () => {
  const zero = { proto: 1, op: "attach", short: SHORT, cols: 0, rows: 24 };
  expect(parseDaemonOp(zero, MAX_CELLS).ok).toBe(false);
  const fraction = { proto: 1, op: "attach", short: SHORT, cols: 80.5, rows: 24 };
  expect(parseDaemonOp(fraction, MAX_CELLS).ok).toBe(false);
  const missing = { proto: 1, op: "attach", short: SHORT, cols: 80 };
  expect(parseDaemonOp(missing, MAX_CELLS).ok).toBe(false);
});

test("a dispatch op is rejected when its embedded dispatch is malformed", () => {
  const bad = { proto: 1, op: "dispatch", d: dispatch({ cwd: 7 }), timeoutMs: 500 };
  expect(parseDaemonOp(bad, MAX_CELLS).ok).toBe(false);
});

test("a lease client keeps its label and replaces a bad cwd, pid and cloud session id", () => {
  const client = parseLeaseClient({ label: "cli", cwd: 5, pid: -1, cloudSessionId: "nope" });
  expect(client).toEqual({ label: "cli", cwd: "(not shown)", pid: 0 });
  const cloud = parseLeaseClient({ label: "cli", cwd: "/w", pid: 9, cloudSessionId: "cse_abc" });
  expect(cloud?.cloudSessionId).toBe("cse_abc");
  expect(parseLeaseClient({ label: "x".repeat(65), cwd: "/w", pid: 9 })).toBeUndefined();
});

test("a lease closes for one of nine documented reasons", () => {
  expect(LEASE_CLOSING_REASONS.length).toBe(9);
  expect(LEASE_CLOSING_REASONS).toContain("upgrade");
  expect(LEASE_CLOSING_REASONS).toContain("idle_exit");
  expect(LEASE_CLOSING_REASONS).toContain("bg_manager_failed");
});

test("a daemon error is classified by the error code carried in its message", () => {
  expect(classifyDaemonError("ERESPAWNING: worker restarting")).toBe("respawning");
  expect(classifyDaemonError("ESTARTING")).toBe("respawning");
  expect(classifyDaemonError("connect ECONNREFUSED /tmp/sock")).toBe("unreachable");
  expect(classifyDaemonError("control socket closed")).toBe("unreachable");
  expect(classifyDaemonError("EHOSTDEAD: host died")).toBe("stalled");
  expect(classifyDaemonError("EKICKED: Session opened in another window")).toBe("kicked");
  expect(classifyDaemonError("something else")).toBe("other");
});

test("a daemon error message carries the session tabs id only when the id is valid", () => {
  const tabs = "0123456789abcdef0123456789abcdef";
  expect(formatDaemonError("EKICKED", tabs, "moved")).toBe("EKICKED:" + tabs + ": moved");
  expect(formatDaemonError("EKICKED", "short", "moved")).toBe("EKICKED: moved");
  expect(formatDaemonError("EKICKED", undefined, "moved")).toBe("EKICKED: moved");
  expect(hasErrorCode("EKICKED: moved")).toBe(true);
  expect(hasErrorCode("moved")).toBe(false);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
