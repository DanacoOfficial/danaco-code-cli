// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy sterowania rozmową: tury, zatrzymanie tury w toku, odcięcie i przywrócenie końca rozmowy, kompakcja.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DeliveryInbox, LoopSignals, TurnDriver, conversationFor, createConversation, loopSignals, registerConversation, releaseConversation, releaseLoopSignals } from "../../src/engine/index.ts";
import type { ConversationControl, LoopEvents, LoopResult } from "../../src/engine/index.ts";
import type { MessageParam } from "../../src/sdk/types.ts";
import { loopBinding } from "../../src/tools/bindings/loop.ts";
import { compactBoundary } from "../../src/core/compaction.ts";
import type { CompactionOutcome } from "../../src/engine/compactor.ts";
import { say, until } from "./helpers.ts";

let dir = "";
let history: MessageParam[] = [];
let injected: string[] = [];
let saves = 0;
let compactions = 0;
let behavior: (events: LoopEvents, signal: AbortSignal) => Promise<LoopResult>;
let driver: TurnDriver;
let conversation: ConversationControl;
const signal = (): AbortSignal => new AbortController().signal;

/** Kompakcja pełna bez wiadomości zachowanych. */
function compactionStub(): CompactionOutcome {
  const boundary = compactBoundary("auto", 900_000, { messagesSummarized: 2 }, "boundary-1", "2026-01-01T00:00:00.000Z");
  return { boundary, summary: { role: "user", content: "summary" }, kept: [], attachments: [], trigger: "auto", preTokens: 900_000, postTokens: 10, usage: undefined, ptlAttempts: 0, replacedByHook: false, keptRange: undefined };
}

/** Pętla zastępcza: odpowiedź modelu trafia do historii bez żądania. */
async function reply(): Promise<LoopResult> {
  const answer = say("answer " + String(history.length));
  history.push({ role: "assistant", content: [{ type: "text", text: "answer " + String(history.length) }] });
  return { end: "completed", turns: 1, last: answer };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "danaco-conversation-"));
  history = [];
  injected = [];
  saves = 0;
  compactions = 0;
  behavior = reply;
  driver = new TurnDriver({
    history,
    inbox: new DeliveryInbox(),
    signals: new LoopSignals(),
    now: () => Date.now(),
    loop: (events, abort) => behavior(events, abort),
    prompt: async (text) => ({ blocked: false, content: text }),
    blocked: () => {},
    finished: async () => {},
    saved: async () => {},
    background: () => 0,
    compacted: () => void compactions++,
    graceMs: 1,
  });
  conversation = createConversation({ driver, dir: () => dir, inject: (message) => void injected.push(message), saved: () => void saves++, now: () => 1000 });
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function threeTurns(): Promise<void> {
  for (const text of ["one", "two", "three"]) await driver.send(text, {}, signal());
}

test("the conversation lists the turns of the Operator with their messages and times", async () => {
  await threeTurns();
  const turns = conversation.turns();
  expect(turns.map((turn) => [turn.number, turn.message])).toEqual([[1, "one"], [2, "two"], [3, "three"]]);
  expect(turns.every((turn) => turn.endedAt !== null && turn.endedAt >= turn.startedAt)).toBe(true);
});

test("truncating removes the turn and the later ones and keeps the removed part in the session directory", async () => {
  await threeTurns();
  const cut = await conversation.truncate(2);
  expect(cut.removed).toBe(2);
  expect(cut.branch).toStartWith(join(dir, "branches") + "/");
  expect(existsSync(cut.branch ?? "")).toBe(true);
  expect(history).toHaveLength(2);
  expect(conversation.turns().map((turn) => turn.number)).toEqual([1]);
  expect(saves).toBe(1);
  expect(await conversation.truncate(7)).toEqual({ branch: null, removed: 0 });
});

test("restoring a kept part replaces the end of the conversation and keeps the replaced part", async () => {
  await threeTurns();
  const before = structuredClone(history);
  const cut = await conversation.truncate(2);
  await driver.send("another two", {}, signal());
  const restored = await conversation.restore(cut.branch ?? "");
  expect(restored.restored).toBe(true);
  expect(history).toEqual(before);
  expect(conversation.turns().map((turn) => [turn.number, turn.message])).toEqual([[1, "one"], [2, "two"], [3, "three"]]);
  const again = await conversation.restore(restored.branch ?? "");
  expect(again.restored).toBe(true);
  expect(conversation.turns().map((turn) => turn.message)).toEqual(["one", "another two"]);
  expect(await conversation.restore(join(dir, "elsewhere.json"))).toEqual({ restored: false, branch: null });
});

test("stopping interrupts the turn in progress and returns after it has ended", async () => {
  let ended = false;
  let running = false;
  behavior = (_events, abort) =>
    new Promise((resolve) => {
      running = true;
      abort.addEventListener("abort", () => {
        ended = true;
        resolve({ end: "aborted", turns: 0, last: undefined });
      });
    });
  const sending = driver.send("long", {}, signal());
  await until(() => running);
  await conversation.stop("rewind of turn 1");
  expect(ended).toBe(true);
  expect((await sending).end).toBe("aborted");
});

test("a compaction makes the earlier turns impossible to truncate and reports itself to the tools", async () => {
  await driver.send("one", {}, signal());
  behavior = async (events) => {
    events.compacted?.(compactionStub());
    return reply();
  };
  await driver.send("two", {}, signal());
  expect(compactions).toBe(1);
  expect(await conversation.truncate(1)).toEqual({ branch: null, removed: 0 });
  expect(history).toHaveLength(4);
});

test("an injected message is passed on as a message of the Operator", async () => {
  await conversation.inject("retry with the hint");
  expect(injected).toEqual(["retry with the hint"]);
});

test("the loop binding offers the conversation of a registered session only", () => {
  const context = { env: {}, cwd: dir, session: { dir, id: "conversation-test-session" }, permission: async () => ({ behavior: "allow" as const }), emit: () => {} };
  expect(loopBinding.services?.(context)).toEqual({});
  registerConversation("conversation-test-session", conversation);
  expect(conversationFor("conversation-test-session")).toBe(conversation);
  expect(loopBinding.services?.(context)).toEqual({ conversation });
  releaseConversation("conversation-test-session");
  expect(loopBinding.services?.(context)).toEqual({});
});

test("the loop binding passes the end of a turn on only for a session led by the agent loop", () => {
  const context = { env: {}, cwd: dir, session: { dir, id: "turn-signal-test-session" }, permission: async () => ({ behavior: "allow" as const }), emit: () => {} };
  expect(loopBinding.options?.(context)).toEqual({});
  const signals = loopSignals("turn-signal-test-session");
  const ended: number[] = [];
  const off = loopBinding.options?.(context).turnSignal?.onTurnEnd((turn) => void ended.push(turn.number));
  signals.emit({ type: "turn_end", turn: 4, at: 1, origin: "operator", end: "completed", report: "done", steps: 1, background: 0 });
  off?.();
  signals.emit({ type: "turn_end", turn: 5, at: 2, origin: "operator", end: "completed", report: "done", steps: 1, background: 0 });
  releaseLoopSignals("turn-signal-test-session");
  expect(ended).toEqual([4]);
});
