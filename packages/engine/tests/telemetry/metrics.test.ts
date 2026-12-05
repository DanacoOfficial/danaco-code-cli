// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/telemetry/metrics.test.ts
// Responsibility:   Testy mierników: agregacja licznika per etykiety, statystyki histogramu, ustawianie wskaźnika oraz stabilny klucz etykiet.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { Meter, labelKey } from "@danaco-code-cli/engine/telemetry/metrics.ts";
import type { HistogramPoint, SumPoint } from "@danaco-code-cli/engine/telemetry/metrics.ts";

test("counter aggregates per label set", () => {
  const meter = new Meter();
  const counter = meter.counter("token.usage.input");
  counter.add(2, { model: "a" });
  counter.add(3, { model: "a" });
  counter.add(5, { model: "b" });
  const points = meter.collect().filter((point): point is SumPoint => point.kind === "sum");
  const forA = points.find((point) => point.labels["model"] === "a");
  const forB = points.find((point) => point.labels["model"] === "b");
  expect(forA?.value).toBe(5);
  expect(forB?.value).toBe(5);
  expect(forA?.monotonic).toBe(true);
});

test("histogram tracks count, sum, min and max", () => {
  const meter = new Meter();
  const histogram = meter.histogram("tool.run.duration");
  histogram.record(10);
  histogram.record(4);
  histogram.record(16);
  const point = meter.collect().find((candidate): candidate is HistogramPoint => candidate.kind === "histogram");
  expect(point?.count).toBe(3);
  expect(point?.sum).toBe(30);
  expect(point?.min).toBe(4);
  expect(point?.max).toBe(16);
});

test("gauge keeps the last set value", () => {
  const meter = new Meter();
  const gauge = meter.gauge("queue.depth");
  gauge.set(7);
  gauge.set(3);
  const point = meter.collect()[0];
  expect(point?.kind).toBe("gauge");
  expect(point && "value" in point ? point.value : null).toBe(3);
});

test("label key is order independent", () => {
  expect(labelKey({ a: "1", b: "2" })).toBe(labelKey({ b: "2", a: "1" }));
  expect(labelKey({})).toBe("");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
