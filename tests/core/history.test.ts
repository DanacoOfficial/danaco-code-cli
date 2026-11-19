// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy magazynów tożsamości sesji i historii tur: przejścia, projekt, tury, kompaktacja i cofanie.

import { expect, test } from "bun:test";
import { systemClock } from "../../src/shared/index.ts";
import { VirtualClock } from "../../src/core/clock.ts";
import { AppendOnlyJournal } from "../../src/core/journal.ts";
import { EventBus } from "../../src/core/event-bus.ts";
import { SessionKernel } from "../../src/core/session-kernel.ts";
import { resolveCoreConfig } from "../../src/core/keys.ts";
import {
  DEFAULT_EARLIER_IDS_LIMIT,
  NoProjectDirectoryError,
  TRANSITION_KINDS,
  appendEarlierIds,
  forkOf,
  handedOnSessionIds,
  historyStore,
  mergeProject,
  sessionIdentityStore,
} from "../../src/core/history.ts";
import type { HistoryState, HistoryView, SessionIdentityState, SessionIdentityView } from "../../src/core/history.ts";

function kernel(env: Record<string, string> = {}): SessionKernel {
  const clock = new VirtualClock("virtual", systemClock, 5000);
  const k = new SessionKernel("session-h", new EventBus(new AppendOnlyJournal(), clock, "block", 100), resolveCoreConfig(env));
  k.register(sessionIdentityStore);
  k.register(historyStore);
  return k;
}

function session(k: SessionKernel): SessionIdentityState {
  return k.state<SessionIdentityState>("session");
}

function history(k: SessionKernel): HistoryState {
  return k.state<HistoryState>("history");
}

test("mergeProject returns null for an empty patch, a project for a complete one and throws for a partial one", () => {
  expect(mergeProject(null, {})).toBeNull();
  expect(mergeProject(null, { originalCwd: "/a", projectRoot: "/a", cwd: "/a/b" })).toEqual({ originalCwd: "/a", projectRoot: "/a", cwd: "/a/b" });
  expect(mergeProject({ originalCwd: "/a", projectRoot: "/a", cwd: "/a" }, { cwd: "/a/c" })?.cwd).toBe("/a/c");
  expect(() => mergeProject(null, { cwd: "/only" })).toThrow(NoProjectDirectoryError);
});

test("a root session identifies itself, becomes its own root and a fork is rejected when it tries to re-identify", () => {
  const k = kernel();
  expect(session(k).kind).toBe("root");
  k.dispatch("session", { type: "session.identify", payload: { id: "session-aaaa000000000001", parentId: "session-parent" }, actor: "system" });
  expect(session(k).id).toBe("session-aaaa000000000001");
  expect(session(k).rootId).toBe("session-aaaa000000000001");
  expect(session(k).parentId).toBe("session-parent");
  expect(k.dispatch("session", { type: "session.identify", payload: { id: "" }, actor: "system" }).ok).toBe(false);
  const fork = forkOf(session(k), "session-fork");
  expect(fork.kind).toBe("fork");
  expect(fork.rootId).toBe("session-aaaa000000000001");
  expect(fork.parentId).toBe("session-aaaa000000000001");
  const result = sessionIdentityStore.apply(fork, { type: "session.identify", payload: { id: "other" }, actor: "operator" }, resolveCoreConfig({}));
  expect(result.ok).toBe(false);
  expect(!result.ok && result.error.message).toBe("A withProject fork cannot re-identify the session");
});

test("setting the project merges directories and rejects a partial set of directories", () => {
  const k = kernel();
  expect(k.dispatch("session", { type: "session.setProject", payload: { cwd: "/x" }, actor: "operator" }).ok).toBe(false);
  k.dispatch("session", { type: "session.setProject", payload: { originalCwd: "/p", projectRoot: "/p", cwd: "/p" }, actor: "operator" });
  k.dispatch("session", { type: "session.setProject", payload: { cwd: "/p/sub" }, actor: "operator" });
  expect(session(k).project).toEqual({ originalCwd: "/p", projectRoot: "/p", cwd: "/p/sub" });
  k.dispatch("session", { type: "session.setIsolationRoot", payload: { isolationRoot: "/iso" }, actor: "operator" });
  expect(session(k).isolationRoot).toBe("/iso");
  k.dispatch("session", { type: "session.setIsolationRoot", payload: { isolationRoot: undefined }, actor: "operator" });
  expect(session(k).isolationRoot).toBeUndefined();
});

test("clear assigns a new id, records the previous one as earlier and keeps the list within the limit without duplicates", () => {
  const k = kernel();
  const first = session(k).id;
  k.dispatch("session", { type: "session.transition", payload: { kind: "clear", nextId: "session-second" }, actor: "operator" });
  expect(session(k).id).toBe("session-second");
  expect(session(k).earlierSessionIds).toEqual([first]);
  expect(session(k).rootId).toBe("session-second");
  expect(session(k).parentId).toBeUndefined();
  for (let i = 0; i < DEFAULT_EARLIER_IDS_LIMIT + 3; i++) k.dispatch("session", { type: "session.transition", payload: { kind: "clear", nextId: `session-n${i}` }, actor: "operator" });
  expect(session(k).earlierSessionIds.length).toBe(DEFAULT_EARLIER_IDS_LIMIT);
  expect(new Set(session(k).earlierSessionIds).size).toBe(DEFAULT_EARLIER_IDS_LIMIT);
  expect(session(k).earlierSessionIds.includes(session(k).id)).toBe(false);
  k.dispatch("session", { type: "session.transition", payload: { kind: "clear", nextId: "session-tiny", earlierIdsLimit: 2 }, actor: "operator" });
  expect(session(k).earlierSessionIds.length).toBe(2);
  expect(session(k).transitions.at(-1)?.kind).toBe("clear");
  expect(session(k).transitions.at(-1)?.at).toBe(5000);
  k.dispatch("session", { type: "session.transition", payload: { kind: "clear" }, actor: "operator" });
  expect(session(k).id.startsWith("session-")).toBe(true);
  expect(sessionIdentityStore.invariants(session(k)).ok).toBe(true);
});

test("fork hands earlier ids on and clears the parent, resume and import require an explicit id and other kinds only record the transition", () => {
  const k = kernel();
  const original = session(k).id;
  k.dispatch("session", { type: "session.transition", payload: { kind: "fork", nextId: "session-forked" }, actor: "operator" });
  expect(session(k).id).toBe("session-forked");
  expect(session(k).parentId).toBeUndefined();
  expect(session(k).earlierSessionIds).toEqual([original]);
  expect(k.dispatch("session", { type: "session.transition", payload: { kind: "resume" }, actor: "operator" }).ok).toBe(false);
  expect(k.dispatch("session", { type: "session.transition", payload: { kind: "import" }, actor: "operator" }).ok).toBe(false);
  expect(k.dispatch("session", { type: "session.transition", payload: { kind: "resume", nextId: "" }, actor: "operator" }).ok).toBe(false);
  expect(k.dispatch("session", { type: "session.transition", payload: { kind: "clear", earlierIdsLimit: -1 }, actor: "operator" }).ok).toBe(false);
  expect(k.dispatch("session", { type: "session.transition", payload: { kind: "teleportation" as never }, actor: "operator" }).ok).toBe(false);
  k.dispatch("session", { type: "session.transition", payload: { kind: "resume", nextId: "session-resumed" }, actor: "operator" });
  expect(session(k).id).toBe("session-resumed");
  expect(session(k).earlierSessionIds).toEqual([]);
  const before = session(k);
  k.dispatch("session", { type: "session.transition", payload: { kind: "compact" }, actor: "system" });
  expect(session(k).id).toBe(before.id);
  expect(session(k).earlierSessionIds).toEqual(before.earlierSessionIds);
  expect(session(k).transitions.map((t) => t.kind)).toEqual(["fork", "resume", "compact"]);
  expect(TRANSITION_KINDS).toContain("teammate");
  const view = k.view<SessionIdentityView>("session");
  expect(view.lastTransition?.kind).toBe("compact");
  expect(view.sessionKind).toBe("root");
});

test("handed-on ids include the current id unless handing on is disabled and appending trims from the left", () => {
  const k = kernel();
  const id = session(k).id;
  expect(handedOnSessionIds(session(k))).toEqual([id]);
  k.dispatch("session", { type: "session.setHandOnDisabled", payload: { disabled: true }, actor: "system" });
  expect(handedOnSessionIds(session(k))).toEqual([]);
  k.dispatch("session", { type: "session.transition", payload: { kind: "clear", nextId: "session-after" }, actor: "operator" });
  expect(session(k).earlierSessionIds).toEqual([]);
  expect(session(k).handOnDisabled).toBe(false);
  expect(appendEarlierIds(["a", "b"], ["b", "c", "d"], 3)).toEqual(["b", "c", "d"]);
  expect(appendEarlierIds(["a"], ["b"], 0)).toEqual([]);
  expect(sessionIdentityStore.restore(sessionIdentityStore.snapshot(session(k)))).toEqual(session(k));
});

test("turns open and close once, attach requests without duplicates and expose the open turn in the view", () => {
  const k = kernel();
  expect(k.dispatch("history", { type: "history.endTurn", payload: {}, actor: "system" }).ok).toBe(false);
  expect(k.dispatch("history", { type: "history.attachRequest", payload: { requestId: "r1" }, actor: "system" }).ok).toBe(false);
  k.dispatch("history", { type: "history.beginTurn", payload: { turnId: "t1" }, actor: "system" });
  expect(k.dispatch("history", { type: "history.beginTurn", payload: { turnId: "t2" }, actor: "system" }).ok).toBe(false);
  expect(k.dispatch("history", { type: "history.attachRequest", payload: { requestId: "" }, actor: "system" }).ok).toBe(false);
  k.dispatch("history", { type: "history.attachRequest", payload: { requestId: "r1" }, actor: "system" });
  k.dispatch("history", { type: "history.attachRequest", payload: { requestId: "r1" }, actor: "system" });
  k.dispatch("history", { type: "history.attachRequest", payload: { requestId: "r2", turnId: "t1" }, actor: "system" });
  expect(history(k).turns[0]?.requestIds).toEqual(["r1", "r2"]);
  expect(k.view<HistoryView>("history").openTurn?.turnId).toBe("t1");
  expect(k.view<HistoryView>("history").undoAvailable).toBe(false);
  k.dispatch("history", { type: "history.endTurn", payload: {}, actor: "system" });
  expect(history(k).turns[0]?.endedSeq).toBeGreaterThan(history(k).turns[0]!.startedSeq);
  expect(k.dispatch("history", { type: "history.endTurn", payload: { turnId: "t1" }, actor: "system" }).ok).toBe(false);
  expect(k.dispatch("history", { type: "history.beginTurn", payload: { turnId: "t1" }, actor: "system" }).ok).toBe(false);
  expect(k.view<HistoryView>("history").openTurn).toBeUndefined();
  expect(k.view<HistoryView>("history").undoAvailable).toBe(true);
});

test("marking compaction targets the open turn, then the last ended turn, or an explicit turn", () => {
  const k = kernel();
  expect(k.dispatch("history", { type: "history.markCompacted", payload: {}, actor: "system" }).ok).toBe(false);
  k.dispatch("history", { type: "history.beginTurn", payload: { turnId: "t1" }, actor: "system" });
  k.dispatch("history", { type: "history.endTurn", payload: {}, actor: "system" });
  k.dispatch("history", { type: "history.markCompacted", payload: {}, actor: "system" });
  expect(history(k).turns[0]?.compacted).toBe(true);
  k.dispatch("history", { type: "history.beginTurn", payload: { turnId: "t2" }, actor: "system" });
  k.dispatch("history", { type: "history.markCompacted", payload: {}, actor: "system" });
  expect(history(k).turns[1]?.compacted).toBe(true);
  expect(k.dispatch("history", { type: "history.markCompacted", payload: { turnId: "nope" }, actor: "system" }).ok).toBe(false);
  expect(k.view<HistoryView>("history").compactedTurns).toBe(2);
});

test("forking at a turn returns the turns to replay up to that turn and counts the branch", () => {
  const k = kernel();
  for (const id of ["t1", "t2", "t3"]) {
    k.dispatch("history", { type: "history.beginTurn", payload: { turnId: id }, actor: "system" });
    k.dispatch("history", { type: "history.endTurn", payload: {}, actor: "system" });
  }
  const result = k.dispatch("history", { type: "history.forkAt", payload: { turnId: "t2", branchId: "branch-x" }, actor: "operator" });
  expect(result.ok).toBe(true);
  const payload = result.ok ? (result.value.events[0]?.payload as { branchId: string; replay: { turnId: string }[] }) : undefined;
  expect(payload?.branchId).toBe("branch-x");
  expect(payload?.replay.map((t) => t.turnId)).toEqual(["t1", "t2"]);
  expect(history(k).forks).toBe(1);
  expect(k.dispatch("history", { type: "history.forkAt", payload: { turnId: "missing" }, actor: "operator" }).ok).toBe(false);
  expect(k.dispatch("history", { type: "history.forkAt", payload: { turnId: "t1", branchId: "" }, actor: "operator" }).ok).toBe(false);
  const generated = k.dispatch("history", { type: "history.forkAt", payload: { turnId: "t1" }, actor: "operator" });
  expect(generated.ok && (generated.value.events[0]?.payload as { branchId: string }).branchId.startsWith("branch-")).toBe(true);
});

test("undo removes the last ended turn, refuses while a turn is open and refuses when nothing is left", () => {
  const k = kernel();
  expect(k.dispatch("history", { type: "history.undo", payload: null, actor: "operator" }).ok).toBe(false);
  k.dispatch("history", { type: "history.beginTurn", payload: { turnId: "t1" }, actor: "system" });
  k.dispatch("history", { type: "history.endTurn", payload: {}, actor: "system" });
  k.dispatch("history", { type: "history.beginTurn", payload: { turnId: "t2" }, actor: "system" });
  expect(k.dispatch("history", { type: "history.undo", payload: null, actor: "operator" }).ok).toBe(false);
  k.dispatch("history", { type: "history.endTurn", payload: {}, actor: "system" });
  const undone = k.dispatch("history", { type: "history.undo", payload: null, actor: "operator" });
  expect(undone.ok && (undone.value.events[0]?.payload as { turnId: string }).turnId).toBe("t2");
  expect(history(k).turns.map((t) => t.turnId)).toEqual(["t1"]);
  k.dispatch("history", { type: "history.undo", payload: null, actor: "operator" });
  expect(history(k).turns).toEqual([]);
  expect(k.dispatch("history", { type: "history.undo", payload: null, actor: "operator" }).ok).toBe(false);
});

test("retention from the HISTORY group trims ended turns and zero means no limit", () => {
  const limited = kernel({ DANACO_HISTORY_RETENTION_TURNS: "2" });
  for (const id of ["t1", "t2", "t3", "t4"]) {
    limited.dispatch("history", { type: "history.beginTurn", payload: { turnId: id }, actor: "system" });
    limited.dispatch("history", { type: "history.endTurn", payload: {}, actor: "system" });
  }
  expect(history(limited).turns.map((t) => t.turnId)).toEqual(["t3", "t4"]);
  const unlimited = kernel();
  for (const id of ["t1", "t2", "t3", "t4"]) {
    unlimited.dispatch("history", { type: "history.beginTurn", payload: { turnId: id }, actor: "system" });
    unlimited.dispatch("history", { type: "history.endTurn", payload: {}, actor: "system" });
  }
  expect(history(unlimited).turns.length).toBe(4);
  expect(historyStore.invariants(history(unlimited)).ok).toBe(true);
  expect(historyStore.restore(historyStore.snapshot(history(unlimited)))).toEqual(history(unlimited));
});

test("clear keeps the existing parent unless asked to set the current session as parent and ignores old ids when handing on is disabled", () => {
  const k = kernel();
  k.dispatch("session", { type: "session.identify", payload: { id: "session-a", parentId: "session-root" }, actor: "system" });
  k.dispatch("session", { type: "session.transition", payload: { kind: "clear", nextId: "session-b" }, actor: "operator" });
  expect(session(k).parentId).toBe("session-root");
  expect(session(k).earlierSessionIds).toEqual(["session-a"]);
  k.dispatch("session", { type: "session.transition", payload: { kind: "clear", nextId: "session-c", setCurrentAsParent: true }, actor: "operator" });
  expect(session(k).parentId).toBe("session-b");
  expect(session(k).earlierSessionIds).toEqual(["session-a", "session-b"]);
  k.dispatch("session", { type: "session.setHandOnDisabled", payload: { disabled: true }, actor: "operator" });
  k.dispatch("session", { type: "session.transition", payload: { kind: "clear", nextId: "session-d" }, actor: "operator" });
  expect(session(k).earlierSessionIds).toEqual([]);
});
