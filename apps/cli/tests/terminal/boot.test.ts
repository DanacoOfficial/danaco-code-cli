// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           apps/cli/tests/terminal/boot.test.ts
// Responsibility:   Testy rozruchu sprawdzają zwalnianie bramy i programów oraz podpięcie sygnałów zakończenia.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { bootSession } from "../../src/terminal/boot.ts";
import type { SignalHost, StopSignal } from "../../src/terminal/boot.ts";
import type { Engine } from "@danaco-code-cli/engine/engine/index.ts";

function fakeEngine(calls: string[], failProgram = false): Engine {
  return {
    programs: {
      close() {
        calls.push("programs");
        if (failProgram) throw new Error("program close failed");
      },
    },
  } as unknown as Engine;
}

function fakeSignals(): SignalHost & { handlers: Map<StopSignal, () => void> } {
  const handlers = new Map<StopSignal, () => void>();
  return {
    handlers,
    once(signal, handler) {
      handlers.set(signal, handler);
    },
    off(signal) {
      handlers.delete(signal);
    },
  };
}

const base = { env: {}, cwd: "/work", permission: async () => ({ behavior: "allow" as const, reason: "ok" }) };

test("closing a booted session releases the programs exactly once", async () => {
  const calls: string[] = [];
  const booted = await bootSession({ ...base, create: async () => fakeEngine(calls), signals: null });
  booted.close();
  booted.close();
  expect(calls).toEqual(["programs"]);
});

test("a failing program shutdown does not break the closing of the session", async () => {
  const calls: string[] = [];
  const booted = await bootSession({ ...base, create: async () => fakeEngine(calls, true), signals: null });
  booted.close();
  expect(calls).toEqual(["programs"]);
});

test("a termination signal closes the session and notifies the caller", async () => {
  const calls: string[] = [];
  const signals = fakeSignals();
  const received: string[] = [];
  await bootSession({ ...base, create: async () => fakeEngine(calls), signals, onSignal: (name) => received.push(name) });
  signals.handlers.get("SIGTERM")?.();
  expect(calls).toEqual(["programs"]);
  expect(received).toEqual(["SIGTERM"]);
  expect(signals.handlers.size).toBe(0);
});

test("a failed creation leaves no signal handlers behind", async () => {
  const signals = fakeSignals();
  await expect(
    bootSession({ ...base, create: async () => Promise.reject(new Error("no account")), signals }),
  ).rejects.toThrow("no account");
  expect(signals.handlers.size).toBe(0);
});

test("a shutdown stops the tools of the session first and waits until they have settled", async () => {
  const calls: string[] = [];
  let settle: () => void = () => {};
  const engine = Object.assign(fakeEngine(calls), {
    close(reason?: string): Promise<void> {
      calls.push("tools: " + String(reason));
      return new Promise<void>((resolve) => (settle = resolve)).then(() => void calls.push("tools settled"));
    },
  });
  const booted = await bootSession({ ...base, create: async () => engine, signals: null });
  const ending = booted.shutdown("operator quit");
  expect(calls).toEqual(["tools: operator quit", "programs"]);
  settle();
  await ending;
  await booted.shutdown();
  expect(calls).toEqual(["tools: operator quit", "programs", "tools settled"]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
