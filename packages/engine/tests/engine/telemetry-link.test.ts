// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/engine/telemetry-link.test.ts
// Responsibility:   Testy powiązania sesji Code CLI z telemetrią: zerowy narzut przy wyłączonej telemetrii oraz kierowanie zdarzeń, kosztów, pomiarów narzędzi i błędów do eksportera przy telemetrii włączonej.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { createEngineTelemetry, SLOW_OPERATION_MS } from "@danaco-code-cli/engine/engine/telemetry-link.ts";
import { settledUsage } from "@danaco-code-cli/sdk/usage.ts";
import type { EnvelopedEvent } from "@danaco-code-cli/engine/core/event.ts";
import { createTelemetryProvider, noopProvider, resolveTelemetryConfig } from "@danaco-code-cli/engine/telemetry/index.ts";
import type { Exporter, LogRecord, MetricPoint, Span } from "@danaco-code-cli/engine/telemetry/index.ts";

interface Captured {
  logs: LogRecord[];
  metrics: MetricPoint[];
  spans: Span[];
  flushes: number;
  shutdowns: number;
}

function capturingExporter(): { exporter: Exporter; captured: Captured } {
  const captured: Captured = { logs: [], metrics: [], spans: [], flushes: 0, shutdowns: 0 };
  const exporter: Exporter = {
    exportLogs: (records) => void captured.logs.push(...records),
    exportSpans: (spans) => void captured.spans.push(...spans),
    exportMetrics: (points) => void captured.metrics.push(...points),
    forceFlush: () => void (captured.flushes += 1),
    shutdown: () => void (captured.shutdowns += 1),
  };
  return { exporter, captured };
}

const ENABLED_ENV = { DANACO_CODE_CLI_TELEMETRY_ENABLED: "true", DANACO_CODE_CLI_TELEMETRY_LOGS_ENABLED: "true", DANACO_CODE_CLI_TELEMETRY_METRICS_ENABLED: "true", DANACO_CODE_CLI_TELEMETRY_METRICS_FLUSH_MS: "0" };

function usageEvent(): EnvelopedEvent {
  const usage = settledUsage({ input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 2, cache_creation_input_tokens: 1 });
  return { seq: 1, logicalTs: 1, wallTs: 1, sessionId: "s", type: "usage.settled", actor: "model", payload: { requestId: "r1", model: "m", modelCode: "m", attempt: 1, usage } };
}

test("telemetry stays disabled by default and every operation has no effect", () => {
  const link = createEngineTelemetry({});
  expect(link.enabled).toBe(false);
  link.start();
  link.event(usageEvent());
  link.tool({ tool: "Bash", runMs: SLOW_OPERATION_MS + 1 });
  link.turn(SLOW_OPERATION_MS + 1);
  link.error(new Error("failure"));
  link.flush();
  link.close();
  expect(createEngineTelemetry({}, noopProvider(resolveTelemetryConfig({}))).enabled).toBe(false);
});

test("enabled telemetry routes session events, cost, tool samples and errors to the exporter and closes once", () => {
  const { exporter, captured } = capturingExporter();
  const provider = createTelemetryProvider(resolveTelemetryConfig(ENABLED_ENV), { exporter });
  const link = createEngineTelemetry(ENABLED_ENV, provider);
  expect(link.enabled).toBe(true);
  link.start();
  link.event(usageEvent());
  link.tool({ tool: "Bash", queuedMs: 1, runMs: 2, totalMs: 3, error: true });
  link.tool({ tool: "Read", runMs: SLOW_OPERATION_MS });
  link.turn(SLOW_OPERATION_MS);
  link.error(new Error("hook failed"));
  link.close();
  link.close();

  expect(captured.logs.map((record) => record.body)).toContain("usage.settled");
  expect(captured.logs.map((record) => record.body)).toContain("hook failed");
  const names = captured.metrics.map((point) => point.name);
  expect(names).toContain("cost.usage");
  expect(names).toContain("tool.error.count");
  expect(names).toContain("operation.slow.duration");
  expect(captured.flushes).toBe(1);
  expect(captured.shutdowns).toBe(1);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
