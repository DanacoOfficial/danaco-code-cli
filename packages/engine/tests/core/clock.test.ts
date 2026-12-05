// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/core/clock.test.ts
// Responsibility:   Testy zegara sesji: tryb wirtualny, czas logiczny oraz wstrzymanie i wznowienie w trybie rzeczywistym.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import type { Clock } from "@danaco-code-cli/shared/index.ts";
import { VirtualClock } from "@danaco-code-cli/engine/core/clock.ts";

function fakeWall(start: number): Clock & { tick(ms: number): void } {
  let now = start;
  return {
    now: () => now,
    monotonicNow: () => now,
    setTimeout: (callback, ms) => {
      const timer = setTimeout(callback, ms);
      return () => clearTimeout(timer);
    },
    tick(ms) {
      now += ms;
    },
  };
}

test("virtual mode: time moves only through advance and timers fire in order", () => {
  const clock = new VirtualClock("virtual", fakeWall(0), 1000);
  const order: string[] = [];
  clock.setTimeout(() => order.push("b"), 50);
  clock.setTimeout(() => order.push("a"), 20);
  const cancel = clock.setTimeout(() => order.push("x"), 30);
  cancel();
  expect(clock.now()).toBe(1000);
  expect(clock.advance(100)).toBe(2);
  expect(order).toEqual(["a", "b"]);
  expect(clock.now()).toBe(1100);
  expect(clock.pendingTimers()).toBe(0);
});

test("logical time increases monotonically with every tick", () => {
  const clock = new VirtualClock("virtual", fakeWall(0));
  expect(clock.tick()).toBe(1);
  expect(clock.tick()).toBe(2);
  expect(clock.logicalTs).toBe(2);
});

test("wall mode: pause freezes time and resume shifts the offset", () => {
  const wall = fakeWall(10000);
  const clock = new VirtualClock("wall", wall);
  expect(clock.now()).toBe(10000);
  clock.pause();
  wall.tick(500);
  expect(clock.now()).toBe(10000);
  clock.resume();
  expect(clock.now()).toBe(10000);
  wall.tick(100);
  expect(clock.now()).toBe(10100);
});

test("advance is rejected in wall mode", () => {
  const clock = new VirtualClock("wall", fakeWall(0));
  expect(() => clock.advance(1)).toThrow();
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
