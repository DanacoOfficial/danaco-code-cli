// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/telemetry/otlp-exporter.test.ts
// Responsibility:   Testy eksportera sieciowego OTLP: ścieżki i nagłówki żądań, pochłanianie błędów, ograniczenie liczby żądań oczekujących, limit czasu, zamknięcie oraz maskowanie danych wrażliwych przed wysyłką.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { exporterFromConfig } from "@danaco-code-cli/engine/telemetry/exporter.ts";
import { resolveTelemetryConfig } from "@danaco-code-cli/engine/telemetry/keys.ts";
import { makeLogRecord } from "@danaco-code-cli/engine/telemetry/log.ts";
import { otlpExporter } from "@danaco-code-cli/engine/telemetry/otlp-exporter.ts";
import type { FetchLike } from "@danaco-code-cli/engine/telemetry/otlp-exporter.ts";
import type { Span } from "@danaco-code-cli/engine/telemetry/trace.ts";

const resource = { attributes: { "service.name": "danaco-code" } };

interface Call {
  readonly url: string;
  readonly init: RequestInit;
}

function recordingFetch(status = 200): { calls: Call[]; fetchFunction: FetchLike } {
  const calls: Call[] = [];
  const fetchFunction: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return { ok: status < 400, status };
  };
  return { calls, fetchFunction };
}

function configOf(extra: Record<string, string> = {}) {
  return resolveTelemetryConfig({
    DANACO_CODE_CLI_TELEMETRY_ENABLED: "true",
    DANACO_CODE_CLI_TELEMETRY_EXPORTERS: "otlp",
    DANACO_CODE_CLI_TELEMETRY_ENDPOINT: "https://collector.example.test:4318",
    DANACO_CODE_CLI_TELEMETRY_HEADERS: "x-tenant=alpha",
    ...extra,
  });
}

const span: Span = {
  name: "tool read",
  kind: "internal",
  context: { traceId: "a".repeat(32), spanId: "b".repeat(16) },
  startUnixMs: 1000,
  endUnixMs: 1500,
  attributes: { "tool.name": "read" },
  events: [],
  status: { code: "ok" },
};

test("each signal is posted as JSON to its own path with the configured headers", async () => {
  const { calls, fetchFunction } = recordingFetch();
  const exporter = otlpExporter(configOf(), resource, { fetch: fetchFunction, now: () => 5000 });
  exporter.exportLogs([makeLogRecord({ severity: "warn", body: "slow", timeUnixMs: 1 })]);
  exporter.exportSpans([span]);
  exporter.exportMetrics([{ kind: "sum", name: "cost.usage", labels: {}, value: 2, monotonic: true }]);
  await exporter.forceFlush();
  expect(calls.map((call) => call.url)).toEqual([
    "https://collector.example.test:4318/v1/logs",
    "https://collector.example.test:4318/v1/traces",
    "https://collector.example.test:4318/v1/metrics",
  ]);
  for (const call of calls) {
    expect(call.init.method).toBe("POST");
    const headers = call.init.headers as Record<string, string>;
    expect(headers["content-type"]).toBe("application/json");
    expect(headers["x-tenant"]).toBe("alpha");
  }
  const traces = JSON.parse(String(calls[1]?.init.body)) as { resourceSpans: Array<{ scopeSpans: Array<{ spans: Array<Record<string, unknown>> }> }> };
  const encoded = traces.resourceSpans[0]?.scopeSpans[0]?.spans[0];
  expect(encoded?.["kind"]).toBe(1);
  expect(encoded?.["status"]).toEqual({ code: 1 });
  const metrics = JSON.parse(String(calls[2]?.init.body)) as { resourceMetrics: Array<{ scopeMetrics: Array<{ metrics: Array<{ sum: { dataPoints: Array<{ timeUnixNano: string }> } }> }> }> };
  expect(metrics.resourceMetrics[0]?.scopeMetrics[0]?.metrics[0]?.sum.dataPoints[0]?.timeUnixNano).toBe("5000000000");
});

test("empty batches produce no request", async () => {
  const { calls, fetchFunction } = recordingFetch();
  const exporter = otlpExporter(configOf(), resource, { fetch: fetchFunction });
  exporter.exportLogs([]);
  exporter.exportSpans([]);
  exporter.exportMetrics([]);
  await exporter.forceFlush();
  expect(calls).toHaveLength(0);
});

test("transport failures and rejected statuses are absorbed", async () => {
  const failing: FetchLike = async () => {
    throw new Error("connection refused");
  };
  const exporter = otlpExporter(configOf(), resource, { fetch: failing });
  exporter.exportSpans([span]);
  await expect(exporter.forceFlush()).resolves.toBeUndefined();
  const { calls, fetchFunction } = recordingFetch(503);
  const rejected = otlpExporter(configOf(), resource, { fetch: fetchFunction });
  rejected.exportSpans([span]);
  await expect(rejected.shutdown()).resolves.toBeUndefined();
  expect(calls).toHaveLength(1);
});

test("the number of pending requests is bounded by the queue capacity", async () => {
  const release: Array<() => void> = [];
  const calls: string[] = [];
  const slow: FetchLike = (url) =>
    new Promise((resolve) => {
      calls.push(url);
      release.push(() => resolve({ ok: true, status: 200 }));
    });
  const exporter = otlpExporter(configOf({ DANACO_CODE_CLI_TELEMETRY_MAX_QUEUE: "1" }), resource, { fetch: slow });
  exporter.exportSpans([span]);
  exporter.exportSpans([span]);
  exporter.exportSpans([span]);
  await Promise.resolve();
  await Promise.resolve();
  expect(calls).toHaveLength(1);
  release.forEach((done) => done());
  await exporter.forceFlush();
});

test("a request exceeding the timeout is aborted", async () => {
  let aborted = false;
  const hanging: FetchLike = (_url, init) =>
    new Promise((_resolve, reject) => {
      init.signal?.addEventListener("abort", () => {
        aborted = true;
        reject(new Error("aborted"));
      });
    });
  const exporter = otlpExporter(configOf({ DANACO_CODE_CLI_TELEMETRY_TIMEOUT_MS: "10" }), resource, { fetch: hanging });
  exporter.exportSpans([span]);
  await exporter.forceFlush();
  expect(aborted).toBe(true);
});

test("nothing is sent after shutdown", async () => {
  const { calls, fetchFunction } = recordingFetch();
  const exporter = otlpExporter(configOf(), resource, { fetch: fetchFunction });
  await exporter.shutdown();
  exporter.exportSpans([span]);
  await exporter.forceFlush();
  expect(calls).toHaveLength(0);
});

test("the factory builds the otlp exporter only when an endpoint is configured", async () => {
  const { calls, fetchFunction } = recordingFetch();
  const without = exporterFromConfig(configOf({ DANACO_CODE_CLI_TELEMETRY_ENDPOINT: "" }), { resource, fetch: fetchFunction });
  without.exportSpans([span]);
  await without.forceFlush();
  expect(calls).toHaveLength(0);
  const withEndpoint = exporterFromConfig(configOf(), { resource, fetch: fetchFunction });
  withEndpoint.exportSpans([span]);
  await withEndpoint.forceFlush();
  expect(calls).toHaveLength(1);
});

test("sensitive data is masked before it leaves the process", async () => {
  const { calls, fetchFunction } = recordingFetch();
  const exporter = exporterFromConfig(configOf(), { resource, fetch: fetchFunction });
  const leaking: Span = {
    ...span,
    name: "http POST https://user:hunter2@host.example.test/v1",
    attributes: { authorization: "Bearer abcdef123456", "http.url": "https://host.example.test/v1?token=abc123&x=1", note: "key sk-abcdefghijklmnop used" },
    events: [{ name: "retry", timeUnixMs: 1, attributes: { password: "hunter2" } }],
    status: { code: "error", message: "failed with api_key=ZZZZ9999" },
  };
  exporter.exportSpans([leaking]);
  exporter.exportLogs([{ ...makeLogRecord({ severity: "error", body: "Authorization: Bearer abcdef123456 rejected", timeUnixMs: 1, maskSecrets: false }), attributes: { cookie: "session=abc" } }]);
  exporter.exportMetrics([{ kind: "sum", name: "http.client.request.count", labels: { target: "https://a:b@host.example.test", token: "t0k3n" }, value: 1, monotonic: true }]);
  await exporter.forceFlush();
  const sent = calls.map((call) => String(call.init.body)).join("\n");
  for (const secret of ["hunter2", "abcdef123456", "abc123", "sk-abcdefghijklmnop", "ZZZZ9999", "session=abc", "t0k3n", "a:b@"]) expect(sent).not.toContain(secret);
  expect(sent).toContain("***");
});

test("masking can be disabled explicitly", async () => {
  const { calls, fetchFunction } = recordingFetch();
  const exporter = exporterFromConfig(configOf({ DANACO_CODE_CLI_TELEMETRY_MASK_SECRETS: "false" }), { resource, fetch: fetchFunction });
  exporter.exportSpans([{ ...span, attributes: { note: "sk-abcdefghijklmnop" } }]);
  await exporter.forceFlush();
  expect(String(calls[0]?.init.body)).toContain("sk-abcdefghijklmnop");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
