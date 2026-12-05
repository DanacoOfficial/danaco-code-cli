// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/engine/host-work.test.ts
// Responsibility:   Testy prac Code CLI w tle spoza rdzenia natywnego: potwierdzenie bez oczekiwania, limit wyniku z plikiem pełnego wyniku, timer i stan.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHostWorks, fixedInput, withoutFixed } from "@danaco-code-cli/engine/engine/host-work.ts";
import type { DeliveryEvent } from "@danaco-code-cli/engine/tools/native/core/index.ts";

let dir = "";
let events: DeliveryEvent[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "danaco-host-work-"));
  events = [];
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

function works(settings = { resultLimit: 1000, timerThresholdMs: 60_000, timerIntervalMs: 60_000 }) {
  return createHostWorks({ directory: () => dir, settings: () => settings, deliver: (event) => void events.push(event), now: () => Date.now() });
}

async function until(probe: () => boolean, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!probe()) {
    if (Date.now() > deadline) throw new Error("timeout");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

test("a call returns at once with host-N and the result of a 1500 ms run arrives later as a result event", async () => {
  const host = works();
  const begin = performance.now();
  const id = host.submit("Workflow", () => new Promise((resolve) => setTimeout(() => resolve({ text: "workflow done", isError: false }), 1500)));
  expect(performance.now() - begin).toBeLessThan(50);
  expect(id).toBe("host-1");
  expect(host.active()).toBe(1);
  await until(() => events.length > 0);
  const event = events[0];
  expect(event?.type === "result" && event.state).toBe("done");
  expect(event?.text).toBe("workflow done");
  expect(host.active()).toBe(0);
});

test("a result above the limit of 1000 characters is cut, and the full one is in a file in the session directory", async () => {
  const host = works();
  const text = "x".repeat(5000);
  host.submit("mcp__fake__echo", async () => ({ text, isError: false }));
  await until(() => events.length > 0);
  const event = events[0];
  if (event?.type !== "result") throw new Error("no result");
  expect(event.text.startsWith("x".repeat(1000) + "\n[")).toBe(true);
  expect(event.text).toContain("[pominięto 4000 zn.; pełny wynik: " + join(dir, "host-results", "host-1.txt") + "]");
  expect(event.chars).toBe(5000);
  expect(readFileSync(event.resultPath, "utf8")).toBe(text);
});

test("a long run gets a timer event after the threshold and state events in the interval; an error becomes a result with the error flag", async () => {
  const host = works({ resultLimit: 1000, timerThresholdMs: 50, timerIntervalMs: 50 });
  host.submit("Agent", () => new Promise((_resolve, reject) => setTimeout(() => reject(new Error("child failed")), 260)));
  await until(() => events.some((event) => event.type === "result"));
  expect(events[0]?.type).toBe("timer");
  expect(events.some((event) => event.type === "status")).toBe(true);
  const result = events.at(-1);
  expect(result?.type === "result" && result.isError).toBe(true);
  expect(result?.text).toBe("ERR internal: child failed");
});

test("closing aborts the running works without delivering them", async () => {
  const host = works();
  let aborted = false;
  host.submit("Workflow", (signal) =>
    new Promise((resolve) => {
      const stop = (): void => {
        aborted = true;
        resolve({ text: "late", isError: false });
      };
      if (signal.aborted) stop();
      else signal.addEventListener("abort", stop);
    }),
  );
  host.close();
  await until(() => aborted);
  expect(host.active()).toBe(0);
  expect(events).toEqual([]);
});

test("the foreground parameters of Agent and Workflow are hidden from the model and fixed to the background value", () => {
  const agent = withoutFixed({ name: "Agent", input_schema: { type: "object", properties: { prompt: { type: "string" }, run_in_background: { type: "boolean" } } } });
  expect(Object.keys(agent.input_schema["properties"] as object)).toEqual(["prompt"]);
  expect(fixedInput("Agent", { prompt: "p", run_in_background: false })).toEqual({ prompt: "p", run_in_background: true });
  expect(fixedInput("Workflow", { script: "s", background: false })).toEqual({ script: "s", background: true });
  expect(fixedInput("Bash", { command: "ls" })).toEqual({ command: "ls" });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
