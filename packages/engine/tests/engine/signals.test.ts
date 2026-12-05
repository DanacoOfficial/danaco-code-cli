// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/engine/signals.test.ts
// Responsibility:   Testy sygnałów pętli: odbiór według rodzaju, wypisanie, błąd odbiorcy i sygnały sesji.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { LoopSignals, loopSignals, releaseLoopSignals } from "@danaco-code-cli/engine/engine/index.ts";
import type { LoopSignal } from "@danaco-code-cli/engine/engine/index.ts";

const START: LoopSignal = { type: "turn_start", turn: 1, at: 10, origin: "operator", text: "hello" };
const END: LoopSignal = { type: "turn_end", turn: 1, at: 20, origin: "operator", end: "completed", report: "done", steps: 1, background: 0 };

test("a listener receives only the signals of its kind and a listener of all kinds receives every signal", () => {
  const signals = new LoopSignals();
  const reports: string[] = [];
  const kinds: string[] = [];
  signals.on("turn_end", (signal) => void reports.push(signal.report));
  signals.onAny((signal) => void kinds.push(signal.type));
  signals.emit(START);
  signals.emit(END);
  expect(reports).toEqual(["done"]);
  expect(kinds).toEqual(["turn_start", "turn_end"]);
});

test("an unsubscribed listener receives nothing more", () => {
  const signals = new LoopSignals();
  const seen: number[] = [];
  const off = signals.on("turn_start", (signal) => void seen.push(signal.at));
  signals.emit(START);
  off();
  signals.emit(START);
  expect(seen).toEqual([10]);
});

test("a failing listener does not stop the other listeners", () => {
  const signals = new LoopSignals();
  const seen: string[] = [];
  signals.onAny(() => {
    throw new Error("listener failed");
  });
  signals.onAny((signal) => void seen.push(signal.type));
  expect(() => signals.emit(START)).not.toThrow();
  expect(seen).toEqual(["turn_start"]);
});

test("the signals of a session are shared by its identifier until they are released", () => {
  const first = loopSignals("signals-test-session");
  expect(loopSignals("signals-test-session")).toBe(first);
  releaseLoopSignals("signals-test-session");
  expect(loopSignals("signals-test-session")).not.toBe(first);
  releaseLoopSignals("signals-test-session");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
