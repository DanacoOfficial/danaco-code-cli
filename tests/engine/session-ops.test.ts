// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy portu operacji sesji (A2): tożsamość, granice tur, cofnięcie rozmowy (rewind), rozwidlenie
// (fork) oraz migawka i przywrócenie przerwanej tury (snapshot/restore).

import { expect, test } from "bun:test";
import { resolveCoreConfig } from "../../src/core/keys.ts";
import { createSessionOps } from "../../src/engine/session-ops.ts";
import type { SessionOpsFactory } from "../../src/engine/pipeline-ports.ts";
import type { MessageParam } from "../../src/sdk/types.ts";

function user(text: string): MessageParam {
  return { role: "user", content: text };
}

function assistant(text: string): MessageParam {
  return { role: "assistant", content: text };
}

function ops(sessionId: string, resume?: string) {
  return createSessionOps({ sessionId, resume, cwd: "/work", config: resolveCoreConfig({}) });
}

// Buduje sesję z trzema zakończonymi turami: u1/a1, u2/a2, u3/a3 (6 wiadomości).
function threeTurns() {
  const session = ops("session-test");
  const messages: MessageParam[] = [];
  const push = (message: MessageParam): void => {
    messages.push(message);
    session.recordMessages(messages);
  };
  push(user("u1"));
  const t1 = session.beginTurn(0);
  push(assistant("a1"));
  session.endTurn(["req1"], false);
  push(user("u2"));
  const t2 = session.beginTurn(2);
  push(assistant("a2"));
  session.endTurn(["req2"], false);
  push(user("u3"));
  const t3 = session.beginTurn(4);
  push(assistant("a3"));
  session.endTurn(["req3"], false);
  return { session, t1, t2, t3, messages };
}

function contents(messages: readonly MessageParam[]): string[] {
  return messages.map((message) => message.content as string);
}

test("identityView reflects the session id, root kind and project", () => {
  const session = ops("session-x");
  const view = session.identityView();
  expect(view.id).toBe("session-x");
  expect(view.sessionKind).toBe("root");
  expect(view.rootId).toBe("session-x");
  expect(view.project?.cwd).toBe("/work");
  expect(session.resumed()).toBe(false);
});

test("beginTurn and endTurn record a turn, attach requests and expose the open turn", () => {
  const session = ops("session-turn");
  session.recordMessages([user("u1")]);
  const turn = session.beginTurn(0);
  expect(turn.endedSeq).toBeUndefined();
  expect(session.openTurn()?.turnId).toBe(turn.turnId);
  session.recordMessages([user("u1"), assistant("a1")]);
  const ended = session.endTurn(["req1"], true);
  expect(ended.turnId).toBe(turn.turnId);
  expect(ended.requestIds).toEqual(["req1"]);
  expect(ended.compacted).toBe(true);
  expect(ended.endedSeq).toBeGreaterThan(0);
  expect(session.openTurn()).toBeUndefined();
  expect(session.turns()).toHaveLength(1);
});

test("rewindTo truncates the conversation to the end of the target turn", () => {
  const first = threeTurns();
  expect(contents(first.session.rewindTo(first.t1.turnId).replay)).toEqual(["u1", "a1"]);

  const last = threeTurns();
  expect(last.session.rewindTo(last.t3.turnId).replay).toHaveLength(last.messages.length);
});

test("rewindTo drops later turn boundaries so a following fork keeps only the retained turns", () => {
  const { session, t1, t2 } = threeTurns();
  session.rewindTo(t1.turnId);
  expect(() => session.fork(t2.turnId)).toThrow();
  expect(contents(session.fork(t1.turnId).replay)).toEqual(["u1", "a1"]);
});

test("fork returns a new child session id and replays up to and including the fork turn", () => {
  const { session, t2 } = threeTurns();
  const forked = session.fork(t2.turnId);
  expect(forked.newSessionId).not.toBe("session-test");
  expect(forked.newSessionId.startsWith("session-")).toBe(true);
  expect(contents(forked.replay)).toEqual(["u1", "a1", "u2", "a2"]);
});

test("fork without a turn id replays the whole conversation", () => {
  const { session, messages } = threeTurns();
  expect(session.fork().replay).toHaveLength(messages.length);
});

test("snapshot then restore rolls back an interrupted turn and its messages", () => {
  const session = ops("session-resume", "session-resume");
  expect(session.resumed()).toBe(true);
  const messages: MessageParam[] = [];
  const push = (message: MessageParam): void => {
    messages.push(message);
    session.recordMessages(messages);
  };
  push(user("u1"));
  session.beginTurn(0);
  push(assistant("a1"));
  session.endTurn(["req1"], false);
  push(user("u2"));
  session.beginTurn(2);
  push(assistant("a2"));
  session.endTurn(["req2"], false);
  const image = session.snapshot();
  expect(session.turns()).toHaveLength(2);

  push(user("u3"));
  session.beginTurn(4);
  push(assistant("a3"));
  session.endTurn(["req3"], false);
  expect(session.turns()).toHaveLength(3);

  const { replay } = session.restore(image.imageHash);
  expect(contents(replay)).toEqual(["u1", "a1", "u2", "a2"]);
  expect(session.turns()).toHaveLength(2);
  expect(session.openTurn()).toBeUndefined();
  expect(contents(session.rewindTo(session.turns()[1]!.turnId).replay)).toEqual(["u1", "a1", "u2", "a2"]);
});

test("unknown turns and images are rejected", () => {
  const { session } = threeTurns();
  expect(() => session.rewindTo("turn-missing")).toThrow();
  expect(() => session.fork("turn-missing")).toThrow();
  expect(() => session.restore("deadbeef")).toThrow();
});

test("createSessionOps is assignable to the SessionOpsFactory port", () => {
  const factory: SessionOpsFactory = createSessionOps;
  const session = factory({ sessionId: "session-port", resume: undefined, cwd: "/work", config: resolveCoreConfig({}) });
  expect(typeof session.identityView).toBe("function");
  expect(typeof session.beginTurn).toBe("function");
  expect(typeof session.fork).toBe("function");
  expect(typeof session.snapshot).toBe("function");
});
