// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/core/event-bus.test.ts
// Responsibility:   Testy szyny zdarzeń: numeracja i znaczniki czasu, polityki kolejki oraz anulowanie subskrypcji.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { systemClock } from "@danaco-code-cli/shared/index.ts";
import { VirtualClock } from "@danaco-code-cli/engine/core/clock.ts";
import { AppendOnlyJournal } from "@danaco-code-cli/engine/core/journal.ts";
import { EventBus } from "@danaco-code-cli/engine/core/event-bus.ts";
import { byType } from "@danaco-code-cli/engine/core/event.ts";

function bus(policy: "drop-oldest" | "block" | "sample" = "drop-oldest", queueMax = 100): EventBus {
  return new EventBus(new AppendOnlyJournal(), new VirtualClock("virtual", systemClock, 5000), policy, queueMax);
}

test("publish assigns seq, stamps time and appends to the journal", async () => {
  const b = bus();
  const seen: string[] = [];
  b.subscribe(byType("x"), (event) => {
    seen.push(event.type);
  });
  const first = b.publish({ sessionId: "s", type: "x", payload: 1 });
  const second = b.publish({ sessionId: "s", type: "y", payload: 2 });
  await b.idle();
  expect(first.seq).toBe(1);
  expect(second.seq).toBe(2);
  expect(first.logicalTs).toBe(1);
  expect(first.wallTs).toBe(5000);
  expect(b.journal.size).toBe(2);
  expect(seen).toEqual(["x"]);
  expect(b.stats().delivered).toBe(1);
});

test("drop-oldest keeps the newest events when the queue overflows", async () => {
  const b = bus("drop-oldest", 2);
  const seen: number[] = [];
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  b.subscribe(
    () => true,
    async (event) => {
      seen.push(event.payload as number);
      if (seen.length === 1) await gate;
    },
  );
  for (let i = 1; i <= 5; i++) b.publish({ sessionId: "s", type: "n", payload: i });
  release();
  await b.idle();
  expect(seen[0]).toBe(1);
  expect(seen.at(-1)).toBe(5);
  expect(b.stats().dropped).toBeGreaterThan(0);
});

test("sample discards new events while the queue is full", async () => {
  const b = bus("sample", 1);
  const seen: number[] = [];
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  b.subscribe(
    () => true,
    async (event) => {
      seen.push(event.payload as number);
      if (seen.length === 1) await gate;
    },
  );
  for (let i = 1; i <= 4; i++) b.publish({ sessionId: "s", type: "n", payload: i });
  release();
  await b.idle();
  expect(seen).toEqual([1, 2]);
  expect(b.stats().dropped).toBe(2);
});

test("unsubscribing stops further deliveries", async () => {
  const b = bus();
  let count = 0;
  const off = b.subscribe(() => true, () => {
    count++;
  });
  b.publish({ sessionId: "s", type: "a", payload: null });
  off();
  b.publish({ sessionId: "s", type: "a", payload: null });
  await b.idle();
  expect(count).toBe(1);
  expect(b.stats().subscribers).toBe(0);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
