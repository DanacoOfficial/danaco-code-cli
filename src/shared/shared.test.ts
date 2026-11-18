// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { expect, test } from "bun:test";
import {
  DanacoError,
  ResultError,
  backoff,
  codePointLength,
  createSignal,
  err,
  isDanacoError,
  isId,
  isSlug,
  newId,
  ok,
  plural,
  sleep,
  systemClock,
  toError,
  truncateHead,
  truncateMiddle,
  truncateTail,
  unwrap,
} from "./index.ts";
import type { Clock } from "./index.ts";

test("result: ok, err, unwrap", () => {
  expect(unwrap(ok(7))).toBe(7);
  const failure = err("zle");
  expect(failure.ok).toBe(false);
  try {
    unwrap(failure);
    expect(true).toBe(false);
  } catch (caught) {
    expect(caught).toBeInstanceOf(ResultError);
    expect((caught as ResultError).error).toBe("zle");
  }
});

test("errors: kod, przyczyna, normalizacja", () => {
  const cause = new Error("x");
  const error = new DanacoError("ERR_TEST", "opis", { cause });
  expect(error.code).toBe("ERR_TEST");
  expect(error.cause).toBe(cause);
  expect(isDanacoError(error)).toBe(true);
  expect(isDanacoError(cause)).toBe(false);
  expect(toError(cause)).toBe(cause);
  expect(toError("tekst").message).toBe("tekst");
  expect(toError({ a: 1 }).message).toBe('{"a":1}');
  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;
  expect(toError(cyclic).message).toBe("[object Object]");
});

test("ids: generacja i walidacja", () => {
  const id = newId("agent-");
  expect(isId(id, "agent-")).toBe(true);
  expect(isId(id, "wf_")).toBe(false);
  expect(isId("agent-xyz", "agent-")).toBe(false);
  expect(newId("wf_", () => new Uint8Array(8))).toBe("wf_0000000000000000");
  expect(isSlug("moja-nazwa_1.2")).toBe(true);
  expect(isSlug("zla nazwa")).toBe(false);
  expect(isSlug("a".repeat(65))).toBe(false);
});

test("clock: zegar systemowy i sleep z przerwaniem", async () => {
  expect(systemClock.now()).toBeGreaterThan(0);
  expect(systemClock.monotonicNow()).toBeGreaterThanOrEqual(0);
  const cancel = systemClock.setTimeout(() => {}, 10_000, { unref: true });
  cancel();
  let fired: (() => void) | undefined;
  const fake: Clock = {
    now: () => 0,
    monotonicNow: () => 0,
    setTimeout(callback) {
      fired = callback;
      return () => {
        fired = undefined;
      };
    },
  };
  const waiting = sleep(5, fake);
  fired?.();
  await waiting;
  const controller = new AbortController();
  const aborted = sleep(5, fake, controller.signal);
  controller.abort();
  expect(aborted).rejects.toThrow("aborted");
  expect(fired).toBeUndefined();
  const already = new AbortController();
  already.abort();
  expect(sleep(5, fake, already.signal)).rejects.toThrow("aborted");
});

test("backoff: wzrost, sufit i warianty jittera", () => {
  expect(backoff({ attempt: 1, baseMs: 500 })).toBe(500);
  expect(backoff({ attempt: 3, baseMs: 500 })).toBe(2000);
  expect(backoff({ attempt: 10, baseMs: 500, capMs: 8000 })).toBe(8000);
  const half = () => 0.5;
  expect(backoff({ attempt: 1, baseMs: 100, jitter: { kind: "proportional", ratio: 0.5 }, random: half })).toBe(125);
  expect(backoff({ attempt: 1, baseMs: 100, jitter: { kind: "symmetric", ratio: 0.5 }, random: half })).toBe(100);
  expect(backoff({ attempt: 1, baseMs: 100, jitter: { kind: "full", floorMs: 20 }, random: half })).toBe(60);
});

test("events: subskrypcja, odpiecie, bledy sluchaczy", () => {
  const signal = createSignal<[number]>();
  const seen: number[] = [];
  const off = signal.subscribe((value) => seen.push(value));
  signal.emit(1);
  off();
  signal.emit(2);
  expect(seen).toEqual([1]);
  signal.subscribe(() => {
    throw new Error("a");
  });
  expect(() => signal.emit(3)).toThrow("a");
  signal.subscribe(() => {
    throw new Error("b");
  });
  expect(() => signal.emit(4)).toThrow(AggregateError);
  signal.clear();
  signal.emit(5);
});

test("text: dlugosc i przycinanie swiadome par surogatow", () => {
  const text = "a😀b😀c";
  expect(codePointLength(text)).toBe(5);
  expect(truncateHead(text, 2)).toBe("a😀");
  expect(truncateHead(text, 0)).toBe("");
  expect(truncateHead(text, 9)).toBe(text);
  expect(truncateTail(text, 2)).toBe("😀c");
  expect(truncateTail(text, 0)).toBe("");
  expect(truncateTail(text, 9)).toBe(text);
  expect(truncateMiddle(text, 1, 1, (n) => "[" + n + "]")).toBe("a[3]c");
  expect(truncateMiddle(text, 3, 3, () => "")).toBe(text);
  expect(plural(1, "plik", "pliki")).toBe("plik");
  expect(plural(3, "plik", "pliki")).toBe("pliki");
});
