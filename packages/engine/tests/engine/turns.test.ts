// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/engine/turns.test.ts
// Responsibility:   Testy tur na zaślepce modelu: zadanie w tle nie wstrzymuje tury, a jego zdarzenia wchodzą do rozmowy same.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NOTIFICATION_CLOSE, NOTIFICATION_OPEN } from "@danaco-code-cli/engine/engine/index.ts";
import type { MessageParam } from "@danaco-code-cli/sdk/types.ts";
import { createBench, message, say, textsOf, until, use, userTexts } from "./helpers.ts";
import type { Bench, BenchOptions } from "./helpers.ts";

let benches: Bench[] = [];

function bench(options: BenchOptions): Bench {
  const created = createBench(options);
  benches.push(created);
  return created;
}

/** Polecenie czyta kolejkę nazwaną i działa do chwili, w której test ją zwolni. */
function gate(dir: string, name = "gate"): { command: string; release(): Promise<void> } {
  const path = join(dir, name);
  Bun.spawnSync(["mkfifo", path]);
  return { command: "cat " + name, release: () => writeFile(path, "released\n") };
}

function resultsIn(texts: string[]): string[] {
  return texts.filter((text) => text.includes("[done"));
}

function lastUser(history: MessageParam[]): string[] {
  return textsOf(history.findLast((entry) => entry.role === "user"));
}

afterEach(async () => {
  for (const created of benches.splice(0)) await created.close();
});

test("a long task does not hold the turn and its result starts the next turn without any call", async () => {
  const created = bench({ model: (_params, request) => (request === 1 ? use("call-1", "Bash", { command: "cat gate" }) : say("report " + String(request))) });
  const held = gate(created.dir);
  const started = Date.now();
  const first = await created.driver.send("run the long task", created.events, created.signal, { follow: false });
  expect(Date.now() - started).toBeLessThan(2000);
  expect(first).toMatchObject({ end: "completed", turns: 2 });
  expect(created.link.background()).toBe(1);
  expect(textsOf(created.history[2])[0]).toMatch(/^work-\d+$/);
  expect(created.finished[0]).toMatchObject({ origin: "operator", final: true, background: 1, report: "report 2" });
  expect(resultsIn(userTexts(created.history))).toEqual([]);

  await held.release();
  expect(await created.driver.wake.next(created.signal)).toBe(true);
  const second = await created.driver.resume(created.events, created.signal);
  expect(second).toMatchObject({ end: "completed", turns: 1 });
  const woken = lastUser(created.history);
  expect(woken).toHaveLength(1);
  expect(woken[0]).toStartWith(NOTIFICATION_OPEN);
  expect(woken[0]).toEndWith(NOTIFICATION_CLOSE);
  expect(woken[0]).toContain("released");
  expect(created.requests).toHaveLength(3);
  expect(created.signals.filter((signal) => signal.type === "tool_call")).toHaveLength(1);
  expect(created.finished[1]).toMatchObject({ origin: "delivery", final: true, background: 0, report: "report 3", number: 1 });
  expect(await created.driver.wake.next(created.signal)).toBe(false);
});

test("a send that follows the background work ends after the turn started by the result", async () => {
  const created = bench({ model: (_params, request) => (request === 1 ? use("call-1", "Bash", { command: "cat gate; seq 1 600" }) : say("report " + String(request))) });
  const held = gate(created.dir);
  const sending = created.driver.send("run it", created.events, created.signal);
  await until(() => created.finished.length === 1);
  await held.release();
  const result = await sending;
  expect(result.end).toBe("completed");
  expect(result.turns).toBe(3);
  const event = created.delivered.find((delivered) => delivered.event.type === "result" && delivered.event.tool === "Bash");
  expect(lastUser(created.history)[0]).toContain(event?.text ?? "missing");
  expect(created.finished.map((turn) => turn.final)).toEqual([true, true]);
});

test("a result above the limit enters the conversation cut and names a file inside the session directory", async () => {
  const created = bench({ model: (_params, request) => (request === 1 ? use("call-1", "Bash", { command: "seq 1 2000" }) : say("done")) });
  await created.driver.send("print many lines", created.events, created.signal);
  const text = resultsIn(userTexts(created.history))[0] ?? "";
  const cut = /\[pominięto (\d+) zn\.; pełny wynik: ([^\]]+)\]/.exec(text);
  expect(cut).not.toBeNull();
  const path = cut?.[2] ?? "";
  expect(path).toStartWith(join(created.dir, "native") + "/");
  expect(readFileSync(path, "utf8")).toContain("\n1999\n2000\n");
  const event = created.delivered.find((delivered) => delivered.event.type === "result" && delivered.event.tool === "Bash")?.event;
  expect(event?.type === "result" ? event.text.length - (cut?.[0].length ?? 0) : -1).toBeLessThanOrEqual(1100);
  expect(existsSync(join(created.dir, "native", "results"))).toBe(true);
});

test("a task above the threshold gives a timer event before its result", async () => {
  const created = bench({
    env: { DANACO_CODE_CLI_TOOLS_CORE_WORK_TIMER_THRESHOLD_MS: "100", DANACO_CODE_CLI_TOOLS_CORE_WORK_TIMER_INTERVAL_MS: "100" },
    model: (_params, request) => (request === 1 ? use("call-1", "Bash", { command: "cat gate" }) : say("noted")),
  });
  const held = gate(created.dir);
  const sending = created.driver.send("run it", created.events, created.signal);
  await until(() => created.delivered.some((delivered) => delivered.event.type === "status"));
  await held.release();
  await sending;
  const kinds = created.delivered.filter((delivered) => delivered.event.tool === "Bash").map((delivered) => delivered.event.type);
  expect(kinds.indexOf("timer")).toBeGreaterThan(-1);
  expect(kinds.indexOf("timer")).toBeLessThan(kinds.indexOf("status"));
  expect(kinds.at(-1)).toBe("result");
  const timer = created.delivered.find((delivered) => delivered.event.type === "timer")?.text ?? "missing";
  const texts = userTexts(created.history);
  const timerAt = texts.findIndex((text) => text.includes(timer));
  expect(timerAt).toBeGreaterThan(-1);
  expect(timerAt).toBeLessThan(texts.findIndex((text) => text.includes("[done")));
  expect(created.signals.filter((signal) => signal.type === "turn_start" && signal.origin === "delivery").length).toBeGreaterThanOrEqual(2);
});

test("events collected during one step enter the running turn as one block in the order of delivery", async () => {
  const count = (): number => created.delivered.filter((delivered) => delivered.event.type === "result" && delivered.event.tool === "Stat").length;
  const created = bench({
    model: async (_params, request) => {
      if (request === 1) return message([stat("call-1", "a.txt"), stat("call-2", "b.txt")], "tool_use");
      if (request === 2) return (await until(() => count() === 2), message([stat("call-3", "c.txt")], "tool_use"));
      return (await until(() => count() === 3), say("all three checked"));
    },
  });
  const stat = (id: string, name: string) => ({ type: "tool_use" as const, id, name: "Stat", input: { paths: [join(created.dir, name)] } });
  for (const name of ["a.txt", "b.txt", "c.txt"]) writeFileSync(join(created.dir, name), name);
  const result = await created.driver.send("check the files", created.events, created.signal, { follow: false });
  expect(result.turns).toBe(3);
  const third = created.requests[2]?.messages.at(-1);
  const blocks = typeof third?.content === "string" ? [] : (third?.content ?? []);
  expect(blocks.map((block) => block.type)).toEqual(["tool_result", "text"]);
  const merged = textsOf(third)[1] ?? "";
  expect(merged).toStartWith(NOTIFICATION_OPEN);
  expect(merged).toEndWith(NOTIFICATION_CLOSE);
  const order = created.delivered.filter((delivered) => delivered.event.type === "result" && delivered.event.tool === "Stat").map((delivered) => delivered.text);
  expect(merged.indexOf(order[0] ?? "missing")).toBeGreaterThan(-1);
  expect(merged.indexOf(order[0] ?? "missing")).toBeLessThan(merged.indexOf(order[1] ?? "missing"));
  expect(merged).not.toContain("c.txt");
  const definitionAt = created.requests.findIndex((request) => textsOf(request.messages.at(-1)).some((text) => text.includes("[definicja]")));
  expect(definitionAt === 1 || definitionAt === 2).toBe(true);
  expect(created.finished[0]?.final).toBe(true);
  expect(created.inbox.wakeful).toBe(true);
  const after = await created.driver.resume(created.events, created.signal);
  expect(after?.turns).toBe(1);
  expect(lastUser(created.history)[0]).toContain("c.txt");
});

test("a batch limit leaves the remaining events for the next step of the same turn", async () => {
  const created = bench({
    limits: { batchEvents: 1 },
    model: async (_params, request) => {
      const stat = (id: string) => ({ type: "tool_use" as const, id, name: "Stat", input: { paths: [join(created.dir, "a.txt")] } });
      if (request === 1) return message([stat("call-1"), stat("call-2")], "tool_use");
      if (request === 2) return (await until(() => created.inbox.size >= 2), use("call-3", "Bash", { command: "echo next" }));
      return say("done");
    },
  });
  writeFileSync(join(created.dir, "a.txt"), "a");
  await created.driver.send("check", created.events, created.signal);
  const texts = userTexts(created.history).filter((text) => text.startsWith(NOTIFICATION_OPEN));
  expect(texts.some((text) => /\[w kolejce pozostało \d+ zdarzeń; wejdą do rozmowy w następnym kroku\]/.test(text))).toBe(true);
  const perBlock = texts.map((text) => text.split("[done").length - 1 + (text.includes("[definicja]") ? 1 : 0));
  expect(Math.max(...perBlock)).toBe(1);
  expect(texts.filter((text) => text.includes("Stat [done"))).toHaveLength(2);
});

test("the signals of a turn follow its course and end with the final report", async () => {
  const created = bench({ model: (_params, request) => (request === 1 ? use("call-1", "Bash", { command: "echo hi" }) : say("final report")) });
  await created.driver.send("say hi", created.events, created.signal, { follow: false });
  expect(created.signals.map((signal) => signal.type)).toEqual(["turn_start", "operator_message", "tool_call", "tool_result", "agent_text", "turn_end"]);
  const end = created.signals.at(-1);
  expect(end).toMatchObject({ type: "turn_end", turn: 1, origin: "operator", end: "completed", report: "final report", steps: 2 });
  const result = created.signals.find((signal) => signal.type === "tool_result");
  expect(result?.type === "tool_result" ? result.outcome.content : "").toMatch(/^work-\d+$/);
});

test("a message of the Operator from the queue starts a turn of the Operator with the next number", async () => {
  const created = bench({ model: (_params, request) => say("report " + String(request)) });
  await created.driver.send("first task", created.events, created.signal);
  const native = created.link.attach().native;
  const added = native.operator("PromptQuery", { action: "add", content: "task from the queue" });
  expect(added.accepted).toBe(true);
  await until(() => native.executor.work(added.id ?? "")?.state === "done");
  expect(created.inbox.wakeful).toBe(false);
  await created.driver.send("second task", created.events, created.signal);
  const starts = created.signals.filter((signal) => signal.type === "turn_start");
  expect(starts.map((signal) => [signal.turn, signal.type === "turn_start" ? signal.origin : ""])).toEqual([[1, "operator"], [2, "operator"], [3, "operator"]]);
  const queued = lastUser(created.history).join("\n");
  expect(queued).toContain("task from the queue");
  expect(queued).not.toContain(NOTIFICATION_OPEN);
  expect(created.driver.turns().map((turn) => turn.number)).toEqual([1, 2, 3]);
  expect(created.driver.turns()[2]?.message).toContain("task from the queue");
  expect(created.signals.filter((signal) => signal.type === "operator_message")).toHaveLength(3);
});

test("every turn ended with the final report releases one message of the Operator from the queue while a task still runs in the background", async () => {
  const created = bench({ model: (_params, request) => (request === 1 ? use("call-1", "Bash", { command: "cat gate" }) : say("report " + String(request))) });
  gate(created.dir);
  const native = created.link.attach().native;
  const added = native.operator("PromptQuery", { action: "add", contents: ["QUEUED-ONE", "QUEUED-TWO"] });
  await until(() => native.executor.work(added.id ?? "")?.state === "done");
  await created.driver.send("run the long task", created.events, created.signal, { follow: false });
  expect(created.finished[0]).toMatchObject({ final: true, background: 1 });
  expect(created.inbox.wakeful).toBe(true);

  await created.driver.resume(created.events, created.signal);
  expect(lastUser(created.history).join("\n")).toContain("QUEUED-ONE");
  expect(lastUser(created.history).join("\n")).not.toContain("QUEUED-TWO");
  expect(created.link.background()).toBe(1);

  await created.driver.resume(created.events, created.signal);
  expect(lastUser(created.history).join("\n")).toContain("QUEUED-TWO");
  expect(created.link.background()).toBe(1);
  expect(created.finished.map((turn) => [turn.final, turn.background])).toEqual([
    [true, 1],
    [true, 1],
    [true, 1],
  ]);
  expect(created.signals.filter((signal) => signal.type === "turn_start").map((signal) => (signal.type === "turn_start" ? signal.origin : ""))).toEqual(["operator", "operator", "operator"]);
});

test("a notification blocked by a hook stays in the inbox and enters the conversation with the next message of the Operator", async () => {
  let block = true;
  const created = bench({
    model: (_params, request) => (request === 1 ? use("call-1", "Bash", { command: "echo blocked-result" }) : say("report " + String(request))),
    prompt: (text) => (block && text.startsWith(NOTIFICATION_OPEN) ? { blocked: true, reason: "blocked by the test" } : { blocked: false, content: text }),
  });
  const result = await created.driver.send("run", created.events, created.signal);
  expect(result.turns).toBe(2);
  expect(created.inbox.held).toBe(true);
  expect(resultsIn(userTexts(created.history))).toEqual([]);
  block = false;
  await created.driver.send("go on", created.events, created.signal);
  expect(resultsIn(lastUser(created.history))).toHaveLength(1);
  expect(lastUser(created.history)[0]).toBe("go on");
});

test("a result waits for its hooks before it enters the conversation and the session does not end meanwhile", async () => {
  let release: (notes: string[]) => void = () => {};
  const reviewed = new Promise<string[]>((resolve) => (release = resolve));
  const created = bench({
    model: (_params, request) => (request === 1 ? use("call-1", "Bash", { command: "echo reviewed-result" }) : say("report " + String(request))),
    review: () => reviewed,
  });
  const sending = created.driver.send("run", created.events, created.signal);
  await until(() => created.delivered.some((delivered) => delivered.event.type === "result" && delivered.event.tool === "Bash"));
  await until(() => created.finished.length === 1);
  expect(resultsIn(userTexts(created.history))).toEqual([]);
  expect(created.link.background()).toBe(1);
  release(["note of the hook"]);
  await sending;
  const woken = lastUser(created.history)[0] ?? "";
  expect(woken).toContain("reviewed-result");
  expect(woken.indexOf("note of the hook")).toBeGreaterThan(woken.indexOf("reviewed-result"));
  expect(created.link.background()).toBe(0);
});

test("an interrupted wait for background work ends the send and leaves the work running", async () => {
  const created = bench({ model: (_params, request) => (request === 1 ? use("call-1", "Bash", { command: "cat gate" }) : say("started")) });
  gate(created.dir);
  const sending = created.driver.send("run it", created.events, created.signal);
  await until(() => created.finished.length === 1);
  created.abort();
  const result = await sending;
  expect(result.turns).toBe(2);
  expect(created.link.background()).toBe(1);
});

test("closing the session stops the background work and the turn signal has requested the checkpoints", async () => {
  const created = bench({ model: (_params, request) => (request === 1 ? use("call-1", "Bash", { command: "cat gate" }) : say("started")) });
  gate(created.dir);
  await created.driver.send("run it", created.events, created.signal, { follow: false });
  const native = created.link.attach().native;
  const id = textsOf(created.history[2])[0] ?? "";
  expect(native.executor.work(id)?.state).toBe("running");
  const checkpoints = native.executor.works().filter((work) => work.tool === "SessionCheckpoint");
  expect(checkpoints.map((work) => work.role)).toEqual(["operator", "operator"]);
  await created.link.close("test closes the session");
  expect(native.executor.work(id)?.state).toBe("stopped");
  expect(created.sessions.get(created.dir)).toBeUndefined();
});

test("a work lost with the previous process is reported by an event in the first step after the resume", async () => {
  const dir = mkdtempSync(join(tmpdir(), "danaco-loop-resume-"));
  try {
    const before = bench({ dir, sessionId: "resumed-session", model: (_params, request) => (request === 1 ? use("call-1", "Bash", { command: "cat gate" }) : say("started")) });
    gate(dir);
    await before.driver.send("run it", before.events, before.signal, { follow: false });
    const id = textsOf(before.history[2])[0] ?? "";
    const file = join(dir, "native", "work", id + ".json");
    const running = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    await before.close();
    writeFileSync(file, JSON.stringify({ ...running, host: 2 ** 22 + 1 }));

    const after = bench({ dir, sessionId: "resumed-session", model: () => say("noted the lost work") });
    expect(after.inbox.size).toBeGreaterThanOrEqual(1);
    await after.driver.send("continue", after.events, after.signal, { follow: false });
    const first = textsOf(after.requests[0]?.messages.at(-1)).join("\n");
    expect(first).toContain("continue");
    expect(first).toContain("ERR lost: zadanie " + id);
    expect(first).not.toContain("zadanie obce");
  } finally {
    for (const created of benches.splice(0)) await created.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
