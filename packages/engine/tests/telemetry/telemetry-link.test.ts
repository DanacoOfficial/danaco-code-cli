// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/telemetry/telemetry-link.test.ts
// Responsibility:   Testy powiązania sesji z telemetrią: ślad tur, narzędzi i agentów, pomiar żądań do modelu przez obserwatora transportu, korelacja rekordów dziennika, eksport do odbiornika, jawne wyłączenie oraz brak pracy przy wyłączonej telemetrii.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import type { EnvelopedEvent } from "@danaco-code-cli/engine/core/event.ts";
import { createEngineTelemetry } from "@danaco-code-cli/engine/engine/telemetry-link.ts";
import { readSectorKeys } from "@danaco-code-cli/sdk/keys.ts";
import { Transport } from "@danaco-code-cli/sdk/transport.ts";
import type { AuthSource } from "@danaco-code-cli/sdk/transport.ts";
import type { Exporter } from "@danaco-code-cli/engine/telemetry/exporter.ts";
import type { LogRecord } from "@danaco-code-cli/engine/telemetry/log.ts";
import type { MetricPoint } from "@danaco-code-cli/engine/telemetry/metrics.ts";
import { telemetryFromEnv } from "@danaco-code-cli/engine/telemetry/provider.ts";
import type { FetchLike } from "@danaco-code-cli/engine/telemetry/otlp-exporter.ts";
import type { Span } from "@danaco-code-cli/engine/telemetry/trace.ts";

const ALL_SIGNALS = {
  DANACO_CODE_CLI_TELEMETRY_ENABLED: "true",
  DANACO_CODE_CLI_TELEMETRY_TRACES_ENABLED: "true",
  DANACO_CODE_CLI_TELEMETRY_METRICS_ENABLED: "true",
  DANACO_CODE_CLI_TELEMETRY_LOGS_ENABLED: "true",
  DANACO_CODE_CLI_TELEMETRY_LOG_LEVEL: "debug",
};

function spyExporter(): { logs: LogRecord[]; metrics: MetricPoint[]; spans: Span[]; exporter: Exporter } {
  const logs: LogRecord[] = [];
  const metrics: MetricPoint[] = [];
  const spans: Span[] = [];
  const exporter: Exporter = {
    exportLogs: (records) => void logs.push(...records),
    exportMetrics: (points) => void metrics.push(...points),
    exportSpans: (items) => void spans.push(...items),
    forceFlush: () => {},
    shutdown: () => {},
  };
  return { logs, metrics, spans, exporter };
}

function auth(): AuthSource {
  return { usesTokenCache: false, path: async () => ({ kind: "token" as const, token: "T" }), invalidate() {} };
}

async function modelRequest(): Promise<void> {
  const transport = new Transport({
    baseUrl: "https://api.example.test",
    keys: readSectorKeys({}),
    auth: auth(),
    fetch: async () => new Response('{"usage":{"input_tokens":9,"output_tokens":2}}', { status: 200, headers: { "content-type": "application/json" } }),
  });
  await transport.request({ method: "post", path: "/v1/messages", body: "{}" });
}

function event(type: string, extra: Partial<EnvelopedEvent> = {}): EnvelopedEvent {
  return { seq: 1, logicalTs: 1, wallTs: Date.now(), sessionId: "session-1", type, payload: {}, ...extra };
}

test("a session produces one trace of session, turn, tool, agent and model request spans", async () => {
  const spy = spyExporter();
  const env = { ...ALL_SIGNALS };
  const link = createEngineTelemetry(env, telemetryFromEnv(env, { exporter: spy.exporter }));
  expect(link.enabled).toBe(true);
  link.start();
  link.event(event("turn.started", { correlationId: "corr-7" }));
  await modelRequest();
  link.tool({ tool: "Read", queuedMs: 1, runMs: 4, totalMs: 5 });
  link.tool({ tool: "Agent", runMs: 20, totalMs: 21 });
  link.event(event("agent.finished", { actor: "agent", seq: 2 }));
  link.error(new Error("tool failed with token=abc123"));
  link.turn(60);
  await link.close();
  const names = spy.spans.map((span) => span.name);
  expect(names).toEqual(expect.arrayContaining(["session", "turn", "tool Read", "agent Agent", "http POST"]));
  expect(new Set(spy.spans.map((span) => span.context.traceId)).size).toBe(1);
  const turn = spy.spans.find((span) => span.name === "turn");
  const session = spy.spans.find((span) => span.name === "session");
  expect(turn?.parentSpanId).toBe(session?.context.spanId);
  expect(turn?.status.code).toBe("error");
  expect(turn?.events.map((item) => item.name)).toContain("agent.finished");
  for (const child of ["tool Read", "agent Agent", "http POST"]) expect(spy.spans.find((span) => span.name === child)?.parentSpanId).toBe(turn?.context.spanId);
  expect(spy.spans.find((span) => span.name === "tool Read")?.attributes).toMatchObject({ "correlation.id": "corr-7" });
  expect(session?.attributes).toMatchObject({ "session.id": "session-1" });
});

test("model request timing and token usage reach the metrics while the session is open only", async () => {
  const spy = spyExporter();
  const env = { ...ALL_SIGNALS };
  const provider = telemetryFromEnv(env, { exporter: spy.exporter });
  const link = createEngineTelemetry(env, provider);
  link.start();
  await modelRequest();
  const during = provider.meter().collect();
  expect(during.find((point) => point.name === "http.client.duration")).toMatchObject({ kind: "histogram", count: 1 });
  expect(during.find((point) => point.name === "http.client.token.usage" && point.labels["type"] === "input")).toMatchObject({ value: 9 });
  link.tool({ tool: "Read", runMs: 2, totalMs: 3 });
  expect(provider.meter().collect().some((point) => point.name === "tool.total.duration")).toBe(true);
  await link.close();
  await link.close();
  await modelRequest();
  const duration = provider.meter().collect().find((point) => point.name === "http.client.duration");
  expect(duration).toMatchObject({ count: 1 });
  expect(spy.metrics.some((point) => point.name === "http.client.duration")).toBe(true);
});

test("log records emitted during the session carry the identifiers of the current span", async () => {
  const spy = spyExporter();
  const env = { ...ALL_SIGNALS };
  const link = createEngineTelemetry(env, telemetryFromEnv(env, { exporter: spy.exporter }));
  link.start();
  link.event(event("tool.failed"));
  link.error(new Error("boom"));
  await link.close();
  expect(spy.logs.length).toBeGreaterThan(0);
  const traceIds = new Set(spy.spans.map((span) => span.context.traceId));
  for (const record of spy.logs) {
    expect(record.traceId).toBeDefined();
    expect(traceIds.has(record.traceId ?? "")).toBe(true);
  }
});

test("sensitive data from errors is masked before it reaches the exporter", async () => {
  const spy = spyExporter();
  const env = { ...ALL_SIGNALS };
  const link = createEngineTelemetry(env, telemetryFromEnv(env, { exporter: spy.exporter }));
  link.start();
  link.error(new Error("request failed with token=abc123 and Bearer sk-abcdefghijkl"));
  await link.close();
  const dump = JSON.stringify(spy.logs);
  expect(dump).not.toContain("abc123");
  expect(dump).not.toContain("sk-abcdefghijkl");
});

test("the session trace is delivered to the configured receiver", async () => {
  const requests: Array<{ url: string; body: string }> = [];
  const fetchFunction: FetchLike = async (url, init) => {
    requests.push({ url, body: String(init.body) });
    return { ok: true, status: 200 };
  };
  const env = { ...ALL_SIGNALS, DANACO_CODE_CLI_TELEMETRY_EXPORTERS: "otlp", DANACO_CODE_CLI_TELEMETRY_ENDPOINT: "https://collector.example.test", DANACO_CODE_CLI_TELEMETRY_SERVICE_NAME: "probe" };
  const link = createEngineTelemetry(env, telemetryFromEnv(env, { fetch: fetchFunction }));
  link.start();
  link.tool({ tool: "Read", totalMs: 1 });
  link.turn(3);
  await link.close();
  const traces = requests.filter((request) => request.url.endsWith("/v1/traces"));
  expect(traces.length).toBeGreaterThan(0);
  expect(traces.map((request) => request.body).join("")).toContain("tool Read");
  expect(traces[0]?.body).toContain("probe");
  expect(requests.some((request) => request.url.endsWith("/v1/metrics"))).toBe(true);
});

test("explicit disable turns every operation into a no-op and sends nothing", async () => {
  let sent = 0;
  const fetchFunction: FetchLike = async () => {
    sent += 1;
    return { ok: true, status: 200 };
  };
  const env = { ...ALL_SIGNALS, DANACO_CODE_CLI_TELEMETRY_DISABLED: "true", DANACO_CODE_CLI_TELEMETRY_EXPORTERS: "otlp", DANACO_CODE_CLI_TELEMETRY_ENDPOINT: "https://collector.example.test" };
  const provider = telemetryFromEnv(env, { fetch: fetchFunction });
  const link = createEngineTelemetry(env, provider);
  expect(provider.enabled).toBe(false);
  expect(link.enabled).toBe(false);
  link.start();
  link.event(event("turn.started"));
  link.tool({ tool: "Read", totalMs: 1 });
  link.error(new Error("ignored"));
  link.turn(1);
  link.flush();
  await modelRequest();
  await link.close();
  expect(sent).toBe(0);
  expect(provider.meter().collect()).toHaveLength(0);
  expect(provider.tracer().flush()).toHaveLength(0);
});

test("telemetry that is not enabled does no work by default", async () => {
  const provider = telemetryFromEnv({});
  const link = createEngineTelemetry({}, provider);
  expect(link.enabled).toBe(false);
  link.start();
  link.tool({ tool: "Read", totalMs: 1 });
  await modelRequest();
  await link.close();
  expect(provider.meter().collect()).toHaveLength(0);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
