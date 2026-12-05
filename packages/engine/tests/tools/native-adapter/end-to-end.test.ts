// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/native-adapter/end-to-end.test.ts
// Responsibility:   Testy ścieżki od pętli agenta przez wykonawcę narzędzi natywnych do zdarzenia doręczenia w rozmowie.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DeliveryInbox, runLoop } from "@danaco-code-cli/engine/engine/index.ts";
import type { LoopOptions, ToolCall, ToolOutcome } from "@danaco-code-cli/engine/engine/index.ts";
import type { MessageStreamResult } from "@danaco-code-cli/sdk/messages.ts";
import type { ContentBlock, ContentBlockParam, Message, MessageParam, StopReason } from "@danaco-code-cli/sdk/types.ts";
import { NativeSessions } from "@danaco-code-cli/engine/tools/native-adapter/session.ts";
import type { Delivered } from "@danaco-code-cli/engine/tools/native-adapter/contract.ts";
import { createBuiltinRegistry, createToolContext, runBuiltinTool } from "@danaco-code-cli/engine/tools/registry.ts";
import type { ToolContext, ToolRegistry, ToolResult } from "@danaco-code-cli/engine/tools/tool.ts";
import type { ViewModel } from "@danaco-code-cli/engine/view/index.ts";

let dir = "";
let sessions = new NativeSessions();
let registry: ToolRegistry;
let views: ViewModel[] = [];
let log: Delivered[] = [];
let waiters: Array<() => void> = [];
let inbox = new DeliveryInbox();

function env(): Record<string, string> {
  return { PATH: process.env["PATH"] ?? "/usr/bin:/bin", HOME: dir };
}

function context(): ToolContext {
  return createToolContext({
    env: env(),
    cwd: dir,
    signal: new AbortController().signal,
    session: { dir, id: "session-under-test" },
    emit: (view) => void views.push(view),
    permission: async () => ({ behavior: "allow" }),
  });
}

async function call(name: string, input: Record<string, unknown>): Promise<ToolResult> {
  const result = await runBuiltinTool(registry, name, input, context());
  if (!result.ok) throw result.error;
  return result.value;
}

/** Pierwsze zdarzenie spełniające warunek; czeka na nie, gdy jeszcze nie nadeszło. */
async function seen(matches: (delivered: Delivered) => boolean): Promise<Delivered> {
  for (;;) {
    const found = log.find(matches);
    if (found !== undefined) return found;
    await new Promise<void>((resolve) => waiters.push(resolve));
  }
}

function resultOf(id: string): Promise<Delivered> {
  return seen((delivered) => delivered.event.type === "result" && delivered.event.id === id);
}

function definitionOf(tool: string): Promise<Delivered> {
  return seen((delivered) => delivered.event.type === "definition" && delivered.event.tool === tool);
}

function message(content: ContentBlock[], stop: StopReason): Message {
  return {
    id: "msg",
    type: "message",
    role: "assistant",
    model: "test-model",
    model_upstream: "test-model",
    content,
    stop_reason: stop,
    stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: null, cache_read_input_tokens: null },
  };
}

function stream(reply: () => Promise<Message>): MessageStreamResult {
  return {
    requestId: "request",
    async *[Symbol.asyncIterator]() {},
    finalMessage: reply,
  } as unknown as MessageStreamResult;
}

function loopOptions(history: MessageParam[], send: LoopOptions["send"], execute: LoopOptions["execute"]): LoopOptions {
  return {
    model: "test-model",
    maxTokens: 100,
    maxTurns: 4,
    system: "system",
    tools: [],
    history,
    send,
    execute,
    deliveries: () => [inbox.take()?.text ?? ""].filter((text) => text !== ""),
    signal: new AbortController().signal,
  };
}

function textsOf(entry: MessageParam | undefined): string[] {
  if (entry === undefined || typeof entry.content === "string") return [];
  return entry.content.map((block: ContentBlockParam) => (block.type === "text" ? block.text : block.type === "tool_result" ? String(block.content) : ""));
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "danaco-native-bridge-"));
  sessions = new NativeSessions();
  views = [];
  log = [];
  waiters = [];
  inbox = new DeliveryInbox();
  const built = createBuiltinRegistry(env(), sessions);
  if (!built.ok) throw built.error;
  registry = built.value;
  sessions.for(context()).subscribe((delivered) => {
    log.push(delivered);
    inbox.accept(delivered);
    for (const waiter of waiters.splice(0, waiters.length)) waiter();
  });
});

afterEach(async () => {
  await sessions.shutdownAll("test finished");
  rmSync(dir, { recursive: true, force: true });
});

test("a native call from the agent loop returns a receipt at once and its result enters the conversation as a delivery event", async () => {
  const target = join(dir, "sample.txt");
  writeFileSync(target, "hello\n");
  const history: MessageParam[] = [{ role: "user", content: "check the file" }];
  const outcomes: ToolOutcome[] = [];
  const execute = async (toolCall: ToolCall): Promise<ToolOutcome> => {
    const value = await call(toolCall.name, toolCall.input);
    const outcome = { content: value.text ?? "", isError: value.isError === true };
    outcomes.push(outcome);
    return outcome;
  };
  const stat = (id: string): Message => message([{ type: "tool_use", id, name: "Stat", input: { paths: [target] } }], "tool_use");
  const replies: Array<() => Promise<Message>> = [
    async () => stat("call-1"),
    async () => (await resultOf(outcomes[0]?.content ?? ""), await definitionOf("Stat"), stat("call-2")),
    async () => message([{ type: "text", text: "done" }], "end_turn"),
  ];
  let turn = 0;
  const result = await runLoop(loopOptions(history, () => stream(replies[turn++] ?? (async () => message([], "end_turn"))), execute));
  expect(result.end).toBe("completed");
  expect(result.turns).toBe(3);
  const [first, second] = outcomes.map((outcome) => outcome.content);
  expect(outcomes.map((outcome) => outcome.isError)).toEqual([false, false]);
  expect(first).toMatch(/^work-\d+$/);
  expect(second).toMatch(/^work-\d+$/);
  expect(textsOf(history[2])[0]).toBe(first ?? "");
  const afterSecondCall = textsOf(history[4]);
  expect(afterSecondCall).toHaveLength(2);
  expect(afterSecondCall[0]).toBe(second ?? "");
  expect(afterSecondCall[1]).toContain(first + " Stat [definicja]");
  expect(afterSecondCall[1]).toContain(first + " Stat [done");
  expect(afterSecondCall[1]).toContain(target);
  const event = (await resultOf(first ?? "")).event;
  const resultPath = event.type === "result" ? event.resultPath : "";
  expect(resultPath).toBe(join(dir, "native", "results", first + ".txt"));
  expect(readFileSync(resultPath, "utf8")).toContain(target);
  expect(views.length).toBeGreaterThanOrEqual(2);
});

test("a delivery that arrives between turns is injected before the next model request", async () => {
  const target = join(dir, "late.txt");
  writeFileSync(target, "x\n");
  const first = await call("Stat", { paths: [target] });
  await resultOf(first.text ?? "");
  const history: MessageParam[] = [{ role: "user", content: "next question" }];
  const send = (): MessageStreamResult => stream(async () => message([{ type: "text", text: "ok" }], "end_turn"));
  await runLoop(loopOptions(history, send, async () => ({ content: "", isError: false })));
  const texts = textsOf(history[0]);
  expect(texts[0]).toBe("next question");
  expect(texts).toHaveLength(2);
  expect(texts[1]).toContain(first.text + " Stat [done");
  expect(inbox.size).toBe(0);
});

test("invalid arguments are rejected in the receipt and the definition is delivered instead of a result", async () => {
  const rejected = await call("Stat", { unknown: 1 });
  expect(rejected.isError).toBe(true);
  expect(rejected.text).toStartWith("ERR invalid_argument");
  const definition = await definitionOf("Stat");
  expect(definition.text).toContain("Schemat wejścia");
  expect(log.map((delivered) => delivered.event.type)).toEqual(["definition"]);
});

test("a tool reserved for the Operator is refused when the model calls it", async () => {
  const refused = await call("PromptQuery", { action: "list" });
  const outcome = refused.isError === true ? (refused.text ?? "") : (await resultOf(refused.text ?? "")).text;
  expect(outcome).toContain("operator_required");
});

test("the session of native tools writes only inside the Code CLI session directory", async () => {
  const done = await call("Stat", { paths: [dir] });
  await resultOf(done.text ?? "");
  expect(existsSync(join(dir, "native", "results", done.text + ".txt"))).toBe(true);
  expect(sessions.get(dir)?.native.executor.origin).toBe("session-under-test");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
