// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/telemetry/mask.test.ts
// Responsibility:   Testy maskowania danych wrażliwych: wartości w treści tekstowej, atrybuty rekordów dziennika oraz opakowanie eksportera maskujące wszystkie sygnały przed przekazaniem.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { maskingExporter, noopExporter } from "@danaco-code-cli/engine/telemetry/exporter.ts";
import type { Exporter } from "@danaco-code-cli/engine/telemetry/exporter.ts";
import { makeLogRecord, maskText } from "@danaco-code-cli/engine/telemetry/log.ts";
import type { LogRecord } from "@danaco-code-cli/engine/telemetry/log.ts";
import type { MetricPoint } from "@danaco-code-cli/engine/telemetry/metrics.ts";
import type { Span } from "@danaco-code-cli/engine/telemetry/trace.ts";

test("bearer headers, known key prefixes and web tokens are masked in text", () => {
  expect(maskText("Authorization: Bearer abc.def-123")).not.toContain("abc.def-123");
  expect(maskText("key sk-abcdefghijkl end")).toBe("key *** end");
  expect(maskText("token eyJhbGciOiJIUzI1.eyJzdWIiOiIxMjM0.c2lnbmF0dXJl")).toBe("token ***");
  expect(maskText("ghp_abcdefghijklmnopqrstuvwx")).toBe("***");
  expect(maskText("AKIAABCDEFGHIJKLMNOP")).toBe("***");
});

test("credentials in addresses and assignments are masked while ordinary text is kept", () => {
  expect(maskText("https://user:pw@host.example.test/path")).toBe("https://***@host.example.test/path");
  expect(maskText("GET /v1?token=abc123&page=2")).toBe("GET /v1?token=***&page=2");
  expect(maskText('{"password": "hunter2"}')).not.toContain("hunter2");
  expect(maskText("api_key=ZZZ and secret: yyy")).toBe("api_key=*** and secret: ***");
  expect(maskText("Authorization: Basic dXNlcjpwYXNzd29yZA==")).toBe("Authorization: ***");
  expect(maskText("authorization=Bearer abc.def-123 retry")).toBe("authorization=*** retry");
  const plain = "Narzędzie read zakończyło się w 12 ms";
  expect(maskText(plain)).toBe(plain);
  const prose = "Basic information about the Bearer of the request was logged";
  expect(maskText(prose)).toBe(prose);
});

test("log record bodies and string attributes are masked unless masking is disabled", () => {
  const masked = makeLogRecord({ severity: "error", body: "failed with token=abc123", attributes: { url: "https://u:p@h.example.test", count: 3 }, timeUnixMs: 1 });
  expect(masked.body).toBe("failed with token=***");
  expect(masked.attributes["url"]).toBe("https://***@h.example.test");
  expect(masked.attributes["count"]).toBe(3);
  const raw = makeLogRecord({ severity: "error", body: "failed with token=abc123", timeUnixMs: 1, maskSecrets: false });
  expect(raw.body).toBe("failed with token=abc123");
});

test("the masking exporter passes every signal masked and delegates lifecycle calls", async () => {
  const logs: LogRecord[] = [];
  const spans: Span[] = [];
  const metrics: MetricPoint[] = [];
  let flushed = 0;
  let closed = 0;
  const inner: Exporter = {
    exportLogs: (records) => void logs.push(...records),
    exportSpans: (items) => void spans.push(...items),
    exportMetrics: (points) => void metrics.push(...points),
    forceFlush: () => void (flushed += 1),
    shutdown: () => void (closed += 1),
  };
  const exporter = maskingExporter(inner);
  exporter.exportLogs([{ timeUnixMs: 1, severity: "warn", severityNumber: 13, body: "Bearer abcdefgh", attributes: { secret: "x", ok: "y" } }]);
  exporter.exportSpans([
    {
      name: "call sk-abcdefghijkl",
      kind: "client",
      context: { traceId: "t", spanId: "s" },
      startUnixMs: 1,
      attributes: { "x-api-key": "k" },
      events: [{ name: "token=abc", timeUnixMs: 1, attributes: { cookie: "c" } }],
      status: { code: "error", message: "password=pw" },
    },
  ]);
  exporter.exportMetrics([{ kind: "gauge", name: "g", labels: { authorization: "a", scope: "b" }, value: 1 }]);
  await exporter.forceFlush();
  await exporter.shutdown();
  expect(logs[0]?.body).toBe("Bearer ***");
  expect(logs[0]?.attributes).toEqual({ secret: "***", ok: "y" });
  expect(spans[0]?.name).toBe("call ***");
  expect(spans[0]?.attributes).toEqual({ "x-api-key": "***" });
  expect(spans[0]?.events[0]).toMatchObject({ name: "token=***", attributes: { cookie: "***" } });
  expect(spans[0]?.status).toEqual({ code: "error", message: "password=***" });
  expect(metrics[0]).toMatchObject({ labels: { authorization: "***", scope: "b" } });
  expect([flushed, closed]).toEqual([1, 1]);
});

test("the masking exporter leaves the noop exporter untouched", () => {
  expect(maskingExporter(noopExporter)).toBe(noopExporter);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
