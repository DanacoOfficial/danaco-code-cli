// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/engine/operator-link.test.ts
// Responsibility:   Testy połączenia pętli agenta z sesją Operatora: sygnały, wiadomość Operatora, kontekst rozmowy i kolejka.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { LoopSignals, connectOperator, loopPort, mainConversation } from "@danaco-code-cli/engine/engine/index.ts";
import type { OperatorLinkOptions } from "@danaco-code-cli/engine/engine/index.ts";
import { OperatorSession } from "@danaco-code-cli/engine/operator/session.ts";
import type { MessageStreamResult } from "@danaco-code-cli/sdk/messages.ts";
import type { MessageParam } from "@danaco-code-cli/sdk/types.ts";
import { createBench, say, textsOf, until, use } from "./helpers.ts";
import type { Bench } from "./helpers.ts";

let benches: Bench[] = [];

afterEach(async () => {
  for (const created of benches.splice(0)) await created.close();
});

function linkOptions(created: Bench, session: OperatorSession, released: string[]): OperatorLinkOptions {
  return {
    session,
    signals: new LoopSignals(),
    driver: created.driver,
    history: created.history,
    cwd: created.dir,
    instructions: "project instructions",
    model: { stream: () => ({}) as MessageStreamResult, sessionModel: () => "test-model", maxTokens: () => 100 },
    native: () => created.link.attach().native,
    sideEffects: () => "read",
    release: async () => void released.push("release"),
  };
}

test("a message passed by the Operator session between turns starts a turn of the Operator", async () => {
  const created = createBench({ model: (_params, request) => say("report " + String(request)) });
  benches.push(created);
  await created.driver.send("first", created.events, created.signal);
  const port = loopPort(linkOptions(created, new OperatorSession({ dir: created.dir }), []));
  await port.message("correct the last step", { source: "voice" });
  expect(await created.driver.wake.next(created.signal)).toBe(true);
  await created.driver.resume(created.events, created.signal);
  const starts = created.signals.filter((signal) => signal.type === "turn_start");
  expect(starts.map((signal) => (signal.type === "turn_start" ? signal.origin : ""))).toEqual(["operator", "operator"]);
  expect(textsOf(created.history.at(-2)).join("\n")).toContain("Operator voice-1\ncorrect the last step");
  expect(created.driver.turns().map((turn) => turn.number)).toEqual([1, 2]);
});

test("a message of the coordinating assistant reaches the agent as an assistant event with the coordinator heading, never as the Operator", async () => {
  const created = createBench({ model: (_params, request) => say("report " + String(request)) });
  benches.push(created);
  await created.driver.send("first", created.events, created.signal);
  const seen: string[] = [];
  created.link.watch((delivered) => void seen.push(delivered.event.type + ": " + delivered.text));
  const port = loopPort(linkOptions(created, new OperatorSession({ dir: created.dir }), []));
  await port.message("correct the last step", { source: "assistant", label: "subcor" });
  expect(seen).toEqual(["assistant: Asystent subcor assistant-1\ncorrect the last step"]);
  expect(await created.driver.wake.next(created.signal)).toBe(true);
  await created.driver.resume(created.events, created.signal);
  const starts = created.signals.filter((signal) => signal.type === "turn_start");
  expect(starts.map((signal) => (signal.type === "turn_start" ? signal.origin : ""))).toEqual(["operator", "delivery"]);
  expect(textsOf(created.history.at(-2)).join("\n")).not.toContain("Operator assistant-1");
  expect(mainConversation(created.history).some((entry) => entry.role === "operator" && entry.text.includes("correct the last step"))).toBe(false);
});

test("the context for the assistants carries the conversation by role, the working directory, the running work and the instructions", async () => {
  const created = createBench({ model: (_params, request) => (request === 1 ? use("call-1", "Bash", { command: "cat gate" }) : say("started")) });
  benches.push(created);
  Bun.spawnSync(["mkfifo", created.dir + "/gate"]);
  await created.driver.send("run it", created.events, created.signal, { follow: false });
  const context = await loopPort(linkOptions(created, new OperatorSession({ dir: created.dir }), [])).context();
  expect(context.conversation.map((entry) => entry.role)).toEqual(["operator", "tool", "agent"]);
  expect(context.conversation[0]?.text).toBe("run it");
  expect(context.cwd).toBe(created.dir);
  expect(context.instructions).toBe("project instructions");
  expect(context.tasks).toEqual([{ id: textsOf(created.history[2])[0] ?? "", subject: "Bash", state: "running" }]);
});

test("a notification and a reminder count as service text of the conversation", () => {
  const history: MessageParam[] = [
    { role: "user", content: "<task-notification>\nwork-2 Bash [done]\n</task-notification>" },
    { role: "assistant", content: [{ type: "tool_use", id: "call-1", name: "Bash", input: {} }] },
    { role: "user", content: [{ type: "text", text: "<system-reminder>\nnote\n</system-reminder>" }, { type: "text", text: "go on" }] },
  ];
  expect(mainConversation(history).map((entry) => entry.role)).toEqual(["system", "system", "operator"]);
});

test("the Operator session receives the signals of the loop and a queue change while idle releases the queue at once, also with work in the background", async () => {
  const created = createBench({ model: () => say("done") });
  benches.push(created);
  const session = new OperatorSession({ dir: created.dir });
  const released: string[] = [];
  const options = linkOptions(created, session, released);
  const kinds: string[] = [];
  session.stream.subscribe((event) => void kinds.push(event.kind));
  const disconnect = connectOperator(options);
  const queued = { type: "result" as const, id: "work-9", tool: "PromptQuery", command: "add", at: 1, text: "added", state: "done" as const, isError: false, chars: 5, omitted: 0, resultPath: "", durationMs: 1 };
  options.signals.emit({ type: "turn_start", turn: 1, at: 1, origin: "operator", text: "hello" });
  session.operatorEvent(queued);
  expect(released).toEqual([]);
  options.signals.emit({ type: "turn_end", turn: 1, at: 2, origin: "operator", end: "completed", report: "done", steps: 1, background: 2 });
  session.operatorEvent(queued);
  await until(() => released.length === 1);
  expect(released).toEqual(["release"]);
  expect(kinds).toEqual(["turn_start", "turn_end"]);
  disconnect();
  options.signals.emit({ type: "turn_start", turn: 2, at: 3, origin: "operator", text: "again" });
  session.operatorEvent(queued);
  expect(kinds).toEqual(["turn_start", "turn_end"]);
  expect(released).toHaveLength(1);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
