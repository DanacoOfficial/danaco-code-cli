// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { expect, test } from "bun:test";
import type { Clock } from "../shared/index.ts";
import { VirtualClock } from "./clock.ts";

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

test("tryb wirtualny: czas plynie tylko przez advance, timery odpalaja w kolejnosci", () => {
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

test("czas logiczny rosnie monotonicznie", () => {
  const clock = new VirtualClock("virtual", fakeWall(0));
  expect(clock.tick()).toBe(1);
  expect(clock.tick()).toBe(2);
  expect(clock.logicalTs).toBe(2);
});

test("tryb sciany: pauza zamraza, resume przesuwa offset", () => {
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

test("advance w trybie sciany jest bledem", () => {
  const clock = new VirtualClock("wall", fakeWall(0));
  expect(() => clock.advance(1)).toThrow();
});
