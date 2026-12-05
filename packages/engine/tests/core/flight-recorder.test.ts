// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/core/flight-recorder.test.ts
// Responsibility:   Testy rejestratora zdarzeń: bufor pierścieniowy, wycinki, oś czasu oraz podłączenie do szyny.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { systemClock } from "@danaco-code-cli/shared/index.ts";
import { VirtualClock } from "@danaco-code-cli/engine/core/clock.ts";
import { AppendOnlyJournal } from "@danaco-code-cli/engine/core/journal.ts";
import { EventBus } from "@danaco-code-cli/engine/core/event-bus.ts";
import { resolveCoreConfig } from "@danaco-code-cli/engine/core/keys.ts";
import { FlightRecorder } from "@danaco-code-cli/engine/core/flight-recorder.ts";
import type { EnvelopedEvent } from "@danaco-code-cli/engine/core/event.ts";

function event(seq: number, wallTs: number, type = "t", extra: Partial<EnvelopedEvent> = {}): EnvelopedEvent {
  return { seq, logicalTs: seq, wallTs, sessionId: "s", type, payload: seq, ...extra };
}

test("the ring keeps only the newest events up to its capacity and counts the dropped ones", () => {
  const recorder = new FlightRecorder(resolveCoreConfig({ DANACO_CODE_CLI_RECORDER_RETENTION: "3" }));
  for (let i = 1; i <= 5; i++) recorder.record(event(i, i * 10));
  expect(recorder.capacity).toBe(3);
  expect(recorder.size).toBe(3);
  expect(recorder.dropped).toBe(2);
  expect(recorder.range(1).map((e) => e.seq)).toEqual([3, 4, 5]);
  expect(recorder.lastSeq).toBe(5);
});

test("events with a non-increasing sequence number are ignored", () => {
  const recorder = new FlightRecorder(resolveCoreConfig({}));
  expect(recorder.record(event(2, 20))).toBe(true);
  expect(recorder.record(event(2, 21))).toBe(false);
  expect(recorder.record(event(1, 22))).toBe(false);
  expect(recorder.size).toBe(1);
});

test("slices by sequence range, wall time, type and request id return the matching events", () => {
  const recorder = new FlightRecorder(resolveCoreConfig({}));
  recorder.record(event(1, 100, "a", { requestId: "r1" }));
  recorder.record(event(2, 200, "b", { requestId: "r1", actor: "operator" }));
  recorder.record(event(3, 300, "a", { requestId: "r2" }));
  expect(recorder.range(2, 3).map((e) => e.seq)).toEqual([2, 3]);
  expect(recorder.since(200).map((e) => e.seq)).toEqual([2, 3]);
  expect(recorder.byType("a").map((e) => e.seq)).toEqual([1, 3]);
  expect(recorder.byRequest("r1").map((e) => e.seq)).toEqual([1, 2]);
  expect(recorder.markers().map((e) => e.seq)).toEqual([2]);
});

test("the timeline buckets events by wall time, keeps empty buckets and is empty without events", () => {
  const recorder = new FlightRecorder(resolveCoreConfig({}));
  expect(recorder.timeline(1000)).toEqual([]);
  recorder.record(event(1, 1500, "a"));
  recorder.record(event(2, 1700, "b"));
  recorder.record(event(3, 3900, "a"));
  const buckets = recorder.timeline(1000);
  expect(buckets.map((b) => [b.fromTs, b.count])).toEqual([[1000, 2], [2000, 0], [3000, 1]]);
  expect(buckets[0]?.byType).toEqual({ a: 1, b: 1 });
  expect(() => recorder.timeline(0)).toThrow();
});

test("attach records every event published on the bus until detached and export produces jsonl", async () => {
  const bus = new EventBus(new AppendOnlyJournal(), new VirtualClock("virtual", systemClock, 5000), "block", 100);
  const recorder = new FlightRecorder(resolveCoreConfig({}));
  const detach = recorder.attach(bus);
  bus.publish({ sessionId: "s", type: "x", payload: 1 });
  bus.publish({ sessionId: "s", type: "y", payload: 2 });
  await bus.idle();
  detach();
  bus.publish({ sessionId: "s", type: "z", payload: 3 });
  await bus.idle();
  expect(recorder.size).toBe(2);
  const lines = recorder.exportJsonl().split("\n");
  expect(lines.length).toBe(2);
  expect(JSON.parse(lines[1] as string).type).toBe("y");
  recorder.clear();
  expect(recorder.size).toBe(0);
  expect(recorder.exportJsonl()).toBe("");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
