// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy kodowania OTLP/JSON: typy wartości atrybutów, czas w nanosekundach oraz struktury logów,
// metryk i spanów.

import { expect, test } from "bun:test";
import { encodeAttributes, encodeLogs, encodeMetrics, encodeSpans, toUnixNano } from "../../src/telemetry/otlp.ts";
import { makeLogRecord } from "../../src/telemetry/log.ts";
import type { MetricPoint } from "../../src/telemetry/metrics.ts";
import type { Resource } from "../../src/telemetry/resource.ts";
import type { Span } from "../../src/telemetry/trace.ts";

const resource: Resource = { attributes: { "service.name": "danaco-code" } };

test("attribute values encode by type", () => {
  const encoded = encodeAttributes({ s: "x", i: 5, d: 2.5, b: true });
  expect(encoded).toContainEqual({ key: "s", value: { stringValue: "x" } });
  expect(encoded).toContainEqual({ key: "i", value: { intValue: "5" } });
  expect(encoded).toContainEqual({ key: "d", value: { doubleValue: 2.5 } });
  expect(encoded).toContainEqual({ key: "b", value: { boolValue: true } });
});

test("nanoseconds are milliseconds times one million", () => {
  expect(toUnixNano(1000)).toBe("1000000000");
});

test("logs encode into resourceLogs with body and severity", () => {
  const record = makeLogRecord({ severity: "warn", body: "slow", timeUnixMs: 2 });
  const payload = encodeLogs(resource, [record]) as { resourceLogs: Array<{ scopeLogs: Array<{ logRecords: Array<Record<string, unknown>> }> }> };
  const logRecord = payload.resourceLogs[0]?.scopeLogs[0]?.logRecords[0];
  expect(logRecord?.["severityText"]).toBe("WARN");
  expect(logRecord?.["body"]).toEqual({ stringValue: "slow" });
});

test("metrics encode sum, gauge and histogram shapes", () => {
  const points: MetricPoint[] = [
    { kind: "sum", name: "c", labels: {}, value: 3, monotonic: true },
    { kind: "gauge", name: "g", labels: {}, value: 9 },
    { kind: "histogram", name: "h", labels: {}, count: 2, sum: 6, min: 1, max: 5 },
  ];
  const payload = encodeMetrics(resource, points) as { resourceMetrics: Array<{ scopeMetrics: Array<{ metrics: Array<Record<string, unknown>> }> }> };
  const metrics = payload.resourceMetrics[0]?.scopeMetrics[0]?.metrics ?? [];
  expect(metrics[0]).toHaveProperty("sum");
  expect(metrics[1]).toHaveProperty("gauge");
  expect(metrics[2]).toHaveProperty("histogram");
});

test("spans encode with start and end nanos", () => {
  const span: Span = { name: "op", kind: "client", context: { traceId: "t", spanId: "s" }, startUnixMs: 1, endUnixMs: 2, attributes: {}, events: [], status: { code: "ok" } };
  const payload = encodeSpans(resource, [span]) as { resourceSpans: Array<{ scopeSpans: Array<{ spans: Array<Record<string, unknown>> }> }> };
  const encoded = payload.resourceSpans[0]?.scopeSpans[0]?.spans[0];
  expect(encoded?.["startTimeUnixNano"]).toBe("1000000");
  expect(encoded?.["endTimeUnixNano"]).toBe("2000000");
});
