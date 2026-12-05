// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/workflow/concurrency.test.ts
// Responsibility:   Testy puli slotów: limit współbieżności, brak limitu, oczekiwanie join oraz rozsuwanie startów.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { SlotPool } from "@danaco-code-cli/engine/workflow/concurrency.ts";
import type { Clock } from "@danaco-code-cli/shared/index.ts";

interface Gate {
  promise: Promise<void>;
  resolve: () => void;
}

function gate(): Gate {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test("the pool runs at most maxConcurrent tasks at once and returns every result in order", async () => {
  const pool = new SlotPool({ maxConcurrent: 2, staggerMs: 0 });
  const gates = [gate(), gate(), gate(), gate()];
  let active = 0;
  let peak = 0;
  const tasks = gates.map((entry, index) =>
    pool.inSlot(async () => {
      active += 1;
      peak = Math.max(peak, active);
      await entry.promise;
      active -= 1;
      return index;
    }),
  );
  for (const entry of gates) entry.resolve();
  const results = await Promise.all(tasks);
  expect(results).toEqual([0, 1, 2, 3]);
  expect(peak).toBe(2);
  expect(pool.peakConcurrency()).toBe(2);
});

test("a zero limit means no cap and every task starts immediately", async () => {
  const pool = new SlotPool({ maxConcurrent: 0, staggerMs: 0 });
  const started: number[] = [];
  const tasks = [0, 1, 2].map((index) =>
    pool.inSlot(async () => {
      started.push(index);
      return index;
    }),
  );
  const results = await Promise.all(tasks);
  expect(results).toEqual([0, 1, 2]);
  expect(started.length).toBe(3);
});

test("join resolves only after every in-flight slot has settled", async () => {
  const pool = new SlotPool({ maxConcurrent: 1, staggerMs: 0 });
  const entry = gate();
  let finished = false;
  const task = pool.inSlot(async () => {
    await entry.promise;
    finished = true;
  });
  let joined = false;
  const waiting = pool.join().then(() => {
    joined = true;
  });
  await Promise.resolve();
  expect(joined).toBe(false);
  entry.resolve();
  await task;
  await waiting;
  expect(finished).toBe(true);
  expect(joined).toBe(true);
});

test("a positive stagger spaces the starts by the configured interval", async () => {
  const waits: number[] = [];
  const clock: Clock = {
    now: () => 1000,
    monotonicNow: () => 0,
    setTimeout: (callback, ms) => {
      waits.push(ms);
      callback();
      return () => undefined;
    },
  };
  const pool = new SlotPool({ maxConcurrent: 10, staggerMs: 100 }, { clock });
  await Promise.all([0, 1, 2].map((index) => pool.inSlot(async () => index)));
  expect([...waits].sort((a, b) => a - b)).toEqual([100, 200]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
