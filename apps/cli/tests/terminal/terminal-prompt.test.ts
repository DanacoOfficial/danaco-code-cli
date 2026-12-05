// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           apps/cli/tests/terminal/terminal-prompt.test.ts
// Responsibility:   Testy znaku zachęty sesji terminala: wiersz Operatora, wybudzenie zdarzeniem zadania w tle i koniec wejścia.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { promptOrWake } from "../../src/terminal/terminal-prompt.ts";
import type { PromptReader } from "../../src/terminal/terminal-prompt.ts";

/** Wiersz poleceń sterowany przez test: `answer` kończy pytanie, `close` zamyka wejście. */
function fakeReader(line = "") {
  const written: string[] = [];
  let settle: { resolve(text: string): void; reject(error: Error): void } | undefined;
  const reader: PromptReader = {
    line,
    question: (_query, options) =>
      new Promise<string>((resolve, reject) => {
        settle = { resolve, reject };
        options.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      }),
    write: (text) => void written.push(text),
  };
  return { reader, written, answer: (text: string) => settle?.resolve(text), close: () => settle?.reject(new Error("closed")) };
}

function fakeWake(initial = false) {
  let pending = initial;
  const listeners = new Set<() => void>();
  return {
    wake: {
      pending: () => pending,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
    },
    listeners,
    arrive() {
      pending = true;
      for (const listener of [...listeners]) listener();
    },
  };
}

test("the prompt returns the line of the Operator and restores the text typed before a wake", async () => {
  const { reader, written, answer } = fakeReader();
  const { wake, listeners } = fakeWake();
  const asked = promptOrWake(reader, wake, "> ", "half a sen");
  answer("half a sentence");
  expect(await asked).toEqual({ kind: "line", text: "half a sentence" });
  expect(written).toEqual(["half a sen"]);
  expect(listeners.size).toBe(0);
});

test("a delivery event that arrives at the prompt interrupts the question and keeps the typed text", async () => {
  const { reader } = fakeReader("typed so far");
  const { wake, arrive, listeners } = fakeWake();
  const asked = promptOrWake(reader, wake, "> ");
  arrive();
  expect(await asked).toEqual({ kind: "wake", typed: "typed so far" });
  expect(listeners.size).toBe(0);
});

test("events that already wait start a turn without asking and a closed input ends the session", async () => {
  const waiting = fakeReader();
  expect(await promptOrWake(waiting.reader, fakeWake(true).wake, "> ", "kept")).toEqual({ kind: "wake", typed: "kept" });
  const closing = fakeReader();
  const asked = promptOrWake(closing.reader, undefined, "> ");
  closing.close();
  expect(await asked).toEqual({ kind: "end" });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
