// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/engine/deliveries.test.ts
// Responsibility:   Testy skrzynki zdarzeń doręczenia: kolejność, łączenie, limity, przepełnienie kolejki i wybudzenie.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { DeliveryInbox, NOTIFICATION_CLOSE, NOTIFICATION_OPEN } from "@danaco-code-cli/engine/engine/index.ts";
import type { DeliveryItem, DeliveryTimers } from "@danaco-code-cli/engine/engine/index.ts";
import type { DeliveryEvent } from "@danaco-code-cli/engine/tools/native/core/index.ts";

function result(id: string, text: string, resultPath = "/session/native/results/" + id + ".txt"): DeliveryItem {
  const event: DeliveryEvent = { type: "result", id, tool: "Bash", command: null, at: 1, text, state: "done", isError: false, chars: text.length, omitted: 0, resultPath, durationMs: 1 };
  return { event, text };
}

function status(id: string, text: string): DeliveryItem {
  const event: DeliveryEvent = { type: "status", id, tool: "Bash", command: null, at: 1, text, state: "running", elapsedMs: 1, note: "" };
  return { event, text };
}

function timer(id: string, text: string): DeliveryItem {
  const event: DeliveryEvent = { type: "timer", id, tool: "Bash", command: null, at: 1, text, elapsedMs: 1, intervalMs: 1 };
  return { event, text };
}

function operator(id: string, text: string): DeliveryItem {
  const event: DeliveryEvent = { type: "operator", id, tool: "Operator", command: null, at: 1, text, chars: text.length, messagePath: "", data: null };
  return { event, text };
}

function definition(id: string, text: string): DeliveryItem {
  const event: DeliveryEvent = { type: "definition", id, tool: "Stat", command: null, at: 1, text, plugin: "files", reason: "first_call", chars: text.length, omitted: 0, definitionPath: "/session/native/catalog/Stat.md", skill: true };
  return { event, text };
}

/** Zegar ręczny: `run` wykonuje wszystkie uzbrojone odliczania. */
function manualTimers(): DeliveryTimers & { run(): void; armed(): number } {
  const pending = new Map<number, () => void>();
  let next = 0;
  return {
    set(run) {
      pending.set(++next, run);
      return next;
    },
    clear: (handle) => void pending.delete(handle as number),
    run() {
      for (const [handle, run] of [...pending]) {
        pending.delete(handle);
        run();
      }
    },
    armed: () => pending.size,
  };
}

test("events collected between steps join into one notification in the order of arrival", () => {
  const inbox = new DeliveryInbox();
  inbox.accept(result("work-1", "first"));
  inbox.accept(timer("work-2", "second"));
  inbox.accept(result("work-3", "third"));
  const batch = inbox.take();
  expect(batch?.text).toBe([NOTIFICATION_OPEN, "first\n\nsecond\n\nthird", NOTIFICATION_CLOSE].join("\n"));
  expect(batch?.items.map((item) => item.event.id)).toEqual(["work-1", "work-2", "work-3"]);
  expect(batch?.remaining).toBe(0);
  expect(inbox.take()).toBeUndefined();
});

test("a message of the Operator stays outside the notification and keeps its wording", () => {
  const inbox = new DeliveryInbox();
  inbox.accept(result("work-1", "tool result"));
  inbox.accept(operator("prompt-1", "do the next thing"));
  const batch = inbox.take();
  expect(batch?.notification).toBe([NOTIFICATION_OPEN, "tool result", NOTIFICATION_CLOSE].join("\n"));
  expect(batch?.operator).toEqual(["do the next thing"]);
  expect(batch?.text).toBe(batch?.notification + "\n\ndo the next thing");
});

test("a batch holds at most the configured number of events and the rest waits for the next step", () => {
  const inbox = new DeliveryInbox({ batchEvents: 2 });
  for (const id of ["work-1", "work-2", "work-3"]) inbox.accept(result(id, "text of " + id));
  const first = inbox.take();
  expect(first?.items.map((item) => item.event.id)).toEqual(["work-1", "work-2"]);
  expect(first?.text).toContain("[w kolejce pozostało 1 zdarzeń; wejdą do rozmowy w następnym kroku]");
  expect(inbox.take()?.items.map((item) => item.event.id)).toEqual(["work-3"]);
});

test("a batch stops before the character budget is exceeded", () => {
  const inbox = new DeliveryInbox({ batchChars: 1000 });
  inbox.accept(result("work-1", "a".repeat(600)));
  inbox.accept(result("work-2", "b".repeat(600)));
  const first = inbox.take();
  expect(first?.items.map((item) => item.event.id)).toEqual(["work-1"]);
  expect(first?.remaining).toBe(1);
  expect(inbox.take()?.items.map((item) => item.event.id)).toEqual(["work-2"]);
});

test("a single event above the budget is cut and points at the file with the full content", () => {
  const inbox = new DeliveryInbox({ batchChars: 1000 });
  inbox.accept(result("work-1", "x".repeat(1500), "/session/native/results/work-1.txt"));
  const text = inbox.take()?.items[0]?.text ?? "";
  expect(text.startsWith("x".repeat(1000) + "\n")).toBe(true);
  expect(text).toEndWith("[pominięto 500 zn.; pełna treść: /session/native/results/work-1.txt]");
});

test("a message of the Operator is never cut", () => {
  const inbox = new DeliveryInbox({ batchChars: 1000 });
  inbox.accept(operator("prompt-1", "y".repeat(1500)));
  expect(inbox.take()?.operator).toEqual(["y".repeat(1500)]);
});

test("a newer status of the same work replaces the older one", () => {
  const inbox = new DeliveryInbox();
  inbox.accept(status("work-1", "after 1 min"));
  inbox.accept(status("work-2", "other work"));
  inbox.accept(status("work-1", "after 2 min"));
  expect(inbox.take()?.items.map((item) => item.text)).toEqual(["other work", "after 2 min"]);
});

test("an overflowing queue drops status and timer events first and reports how many were dropped", () => {
  const inbox = new DeliveryInbox({ queueEvents: 3 });
  inbox.accept(result("work-1", "result one"));
  inbox.accept(status("work-2", "status two"));
  inbox.accept(timer("work-3", "timer three"));
  inbox.accept(result("work-4", "result four"));
  inbox.accept(operator("prompt-1", "operator text"));
  const batch = inbox.take();
  expect(batch?.items.map((item) => item.event.id)).toEqual(["work-1", "work-4", "prompt-1"]);
  expect(batch?.notification).toContain("[pominięto 2 zdarzeń narzędzi w tle ponad limit kolejki;");
});

test("an overflowing queue never drops a message of the Operator", () => {
  const inbox = new DeliveryInbox({ queueEvents: 1 });
  inbox.accept(operator("prompt-1", "first"));
  inbox.accept(operator("prompt-2", "second"));
  expect(inbox.take()?.operator).toEqual(["first", "second"]);
});

test("events close in time wake the subscriber once", () => {
  const timers = manualTimers();
  const inbox = new DeliveryInbox({}, timers);
  let wakes = 0;
  inbox.subscribe(() => void wakes++);
  inbox.accept(result("work-1", "one"));
  inbox.accept(result("work-2", "two"));
  expect(timers.armed()).toBe(1);
  timers.run();
  expect(wakes).toBe(1);
  expect(inbox.wakeful).toBe(true);
});

test("a definition alone does not wake the agent but enters the conversation with the next batch", () => {
  const timers = manualTimers();
  const inbox = new DeliveryInbox({}, timers);
  let wakes = 0;
  inbox.subscribe(() => void wakes++);
  inbox.accept(definition("work-1", "schema"));
  timers.run();
  expect(wakes).toBe(0);
  expect(inbox.wakeful).toBe(false);
  expect(inbox.take()?.text).toContain("schema");
});

test("a held inbox keeps the events and wakes after release", () => {
  const timers = manualTimers();
  const inbox = new DeliveryInbox({}, timers);
  let wakes = 0;
  inbox.subscribe(() => void wakes++);
  inbox.accept(result("work-1", "one"));
  const batch = inbox.take();
  if (batch !== undefined) inbox.restore(batch);
  inbox.hold();
  timers.run();
  expect(wakes).toBe(0);
  expect(inbox.size).toBe(1);
  inbox.release();
  timers.run();
  expect(wakes).toBe(1);
});

test("waiting for an arrival ends with the next event, the timeout or the abort", async () => {
  const inbox = new DeliveryInbox({ wakeDelayMs: 0 });
  const waiting = inbox.arrival(new AbortController().signal, 10_000);
  inbox.accept(result("work-1", "one"));
  await waiting;
  await inbox.arrival(new AbortController().signal, 1);
  const controller = new AbortController();
  const aborted = inbox.arrival(controller.signal, 10_000);
  controller.abort();
  await aborted;
  expect(inbox.size).toBe(1);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
