// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy rozruchu sprawdzają zwalnianie bramy i programów oraz podpięcie sygnałów zakończenia.

import { expect, test } from "bun:test";
import { bootSession } from "../../src/launcher/boot.ts";
import type { SignalHost, StopSignal } from "../../src/launcher/boot.ts";
import type { Engine } from "../../src/engine/index.ts";

function fakeEngine(calls: string[], failProgram = false): Engine {
  return {
    programs: {
      close() {
        calls.push("programs");
        if (failProgram) throw new Error("program close failed");
      },
    },
    gateway: {
      close() {
        calls.push("gateway");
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

test("closing a booted session releases the programs and the gateway exactly once", async () => {
  const calls: string[] = [];
  const booted = await bootSession({ ...base, create: async () => fakeEngine(calls), signals: null });
  booted.close();
  booted.close();
  expect(calls).toEqual(["programs", "gateway"]);
});

test("a failing program shutdown does not prevent the gateway from closing", async () => {
  const calls: string[] = [];
  const booted = await bootSession({ ...base, create: async () => fakeEngine(calls, true), signals: null });
  booted.close();
  expect(calls).toEqual(["programs", "gateway"]);
});

test("a termination signal closes the session and notifies the caller", async () => {
  const calls: string[] = [];
  const signals = fakeSignals();
  const received: string[] = [];
  await bootSession({ ...base, create: async () => fakeEngine(calls), signals, onSignal: (name) => received.push(name) });
  signals.handlers.get("SIGTERM")?.();
  expect(calls).toEqual(["programs", "gateway"]);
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
  expect(calls).toEqual(["tools: operator quit", "programs", "gateway"]);
  settle();
  await ending;
  await booted.shutdown();
  expect(calls).toEqual(["tools: operator quit", "programs", "gateway", "tools settled"]);
});
