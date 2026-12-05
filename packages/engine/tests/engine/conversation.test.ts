// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/engine/conversation.test.ts
// Responsibility:   Testy sterowania rozmową: tury, zatrzymanie tury w toku, odcięcie i przywrócenie końca rozmowy przez liście łańcucha transkryptu, gałęzie sesji zapisanych w `history.json`, kompakcja i kontynuacja tury.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DeliveryInbox, LoopSignals, TurnDriver, conversationFor, createConversation, loopSignals, registerConversation, releaseConversation, releaseLoopSignals } from "@danaco-code-cli/engine/engine/index.ts";
import type { ConversationControl, LoopEvents, LoopResult, TurnRecord } from "@danaco-code-cli/engine/engine/index.ts";
import type { ConversationLedger } from "@danaco-code-cli/engine/engine/conversation.ts";
import type { MessageParam } from "@danaco-code-cli/sdk/types.ts";
import { loopBinding } from "@danaco-code-cli/engine/tools/bindings/loop.ts";
import { compactBoundary } from "@danaco-code-cli/engine/core/compaction.ts";
import type { CompactionOutcome } from "@danaco-code-cli/engine/engine/compactor.ts";
import { say, until } from "./helpers.ts";

let dir = "";
let history: MessageParam[] = [];
let injected: string[] = [];
let restoredLeaves: string[] = [];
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

/** Rejestr liści zastępujący transkrypt: każdy odczyt liścia zachowuje bieżącą rozmowę pod nowym liściem. */
function memoryLedger(): ConversationLedger {
  const leaves = new Map<string, { messages: MessageParam[]; turns: TurnRecord[] }>();
  return {
    leaf() {
      const leaf = "leaf-" + String(leaves.size + 1);
      leaves.set(leaf, structuredClone({ messages: history, turns: [...driver.turns()] }));
      return leaf;
    },
    cut: () => undefined,
    chain: (leaf) => (leaves.has(leaf) ? structuredClone(leaves.get(leaf)) : undefined),
    restore: (leaf) => void restoredLeaves.push(leaf),
  };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "danaco-conversation-"));
  history = [];
  injected = [];
  restoredLeaves = [];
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
  conversation = createConversation({ driver, ledger: memoryLedger(), dir: () => dir, inject: (message) => void injected.push(message) });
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

test("truncating removes the turn and the later ones and returns the leaf of the chain before the cut without a branches directory", async () => {
  await threeTurns();
  const cut = await conversation.truncate(2);
  expect(cut).toEqual({ branch: "leaf-1", removed: 2 });
  expect(existsSync(join(dir, "branches"))).toBe(false);
  expect(history).toHaveLength(2);
  expect(conversation.turns().map((turn) => turn.number)).toEqual([1]);
  expect(await conversation.truncate(7)).toEqual({ branch: null, removed: 0 });
});

test("restoring a leaf brings back its chain, records the restored leaf and keeps the replaced part as a leaf", async () => {
  await threeTurns();
  const before = structuredClone(history);
  const cut = await conversation.truncate(2);
  await driver.send("another two", {}, signal());
  const restored = await conversation.restore(cut.branch ?? "");
  expect(restored).toEqual({ restored: true, branch: "leaf-2" });
  expect(history).toEqual(before);
  expect(restoredLeaves).toEqual(["leaf-1"]);
  expect(conversation.turns().map((turn) => [turn.number, turn.message])).toEqual([[1, "one"], [2, "two"], [3, "three"]]);
  const again = await conversation.restore(restored.branch ?? "");
  expect(again.restored).toBe(true);
  expect(conversation.turns().map((turn) => turn.message)).toEqual(["one", "another two"]);
  expect(await conversation.restore("leaf-unknown")).toEqual({ restored: false, branch: null });
});

test("a branch file of a session saved in history.json is grafted back as new messages of the chain", async () => {
  await threeTurns();
  const legacy = join(dir, "branches", "branch-1-1.json");
  mkdirSync(join(dir, "branches"));
  const kept = { index: 2, messages: [{ role: "user", content: "old two" }, { role: "assistant", content: "old answer" }], turns: [{ number: 2, message: "old two", startedAt: 1, endedAt: 2, index: 2 }] };
  writeFileSync(legacy, JSON.stringify(kept));
  const restored = await conversation.restore(legacy);
  expect(restored).toEqual({ restored: true, branch: "leaf-1" });
  expect(history.slice(2)).toEqual(kept.messages as MessageParam[]);
  expect(conversation.turns().map((turn) => turn.message)).toEqual(["one", "old two"]);
  expect(await conversation.restore(join(dir, "elsewhere.json"))).toEqual({ restored: false, branch: null });
});

test("continuing an interrupted turn keeps its number and appends the continuation to the last user message", async () => {
  history.push({ role: "user", content: "run it" }, { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "Read", input: {} }] }, { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "lost" }] });
  const records: TurnRecord[] = [{ number: 1, message: "run it", startedAt: 1, endedAt: null, index: 0 }];
  const resumed = new TurnDriver({ ...driverHost(), turns: records });
  resumed.carry([{ type: "text", text: "Continue from where you left off." }]);
  await resumed.continueTurn({}, signal());
  expect(history[2]).toEqual({ role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "lost" }, { type: "text", text: "Continue from where you left off." }] });
  expect(records.map((record) => [record.number, record.endedAt !== null])).toEqual([[1, true]]);
  expect(await resumed.continueTurn({}, signal())).toBeUndefined();
});

test("a carried continuation joins the next operator message in the same turn instead of starting a turn by itself", async () => {
  history.push({ role: "user", content: "run it" }, { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "Read", input: {} }] }, { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "done" }] });
  const records: TurnRecord[] = [{ number: 1, message: "run it", startedAt: 1, endedAt: null, index: 0 }];
  const resumed = new TurnDriver({ ...driverHost(), turns: records });
  resumed.carry([{ type: "text", text: "Continue from where you left off." }]);
  expect(history).toHaveLength(3);
  await resumed.send("and then?", {}, signal(), { follow: false });
  const texts = (history[2]?.content as Array<{ type: string; text?: string }>).map((block) => block.text ?? block.type);
  expect(texts).toEqual(["tool_result", "Continue from where you left off.", "and then?"]);
  expect(records.map((record) => record.number)).toEqual([1]);
});

function driverHost(): ConstructorParameters<typeof TurnDriver>[0] {
  return {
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
    graceMs: 1,
  };
}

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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
