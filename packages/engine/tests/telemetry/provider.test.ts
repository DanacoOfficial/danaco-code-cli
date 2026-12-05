// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/telemetry/provider.test.ts
// Responsibility:   Testy fasady providera: wariant pusty o zerowym koszcie, eksport metryk narzędzi przy zrzucie oraz emisja logów dopiero po włączeniu logów.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { createTelemetryProvider } from "@danaco-code-cli/engine/telemetry/provider.ts";
import { resolveTelemetryConfig } from "@danaco-code-cli/engine/telemetry/keys.ts";
import type { Exporter } from "@danaco-code-cli/engine/telemetry/exporter.ts";
import type { LogRecord } from "@danaco-code-cli/engine/telemetry/log.ts";
import type { MetricPoint } from "@danaco-code-cli/engine/telemetry/metrics.ts";
import type { Span } from "@danaco-code-cli/engine/telemetry/trace.ts";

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

test("disabled telemetry yields a zero-cost noop provider", () => {
  const spy = spyExporter();
  const provider = createTelemetryProvider(resolveTelemetryConfig({}), { exporter: spy.exporter });
  expect(provider.enabled).toBe(false);
  provider.start();
  provider.logger().error("ignored");
  provider.toolMetricsBridge().record({ tool: "read", totalMs: 10, error: true });
  provider.forceFlush();
  provider.shutdown();
  expect(spy.logs).toHaveLength(0);
  expect(spy.metrics).toHaveLength(0);
});

test("tool metrics reach the exporter on flush", () => {
  const spy = spyExporter();
  const config = resolveTelemetryConfig({ DANACO_CODE_CLI_TELEMETRY_ENABLED: "true", DANACO_CODE_CLI_TELEMETRY_METRICS_ENABLED: "true" });
  const provider = createTelemetryProvider(config, { exporter: spy.exporter });
  provider.toolMetricsBridge().record({ tool: "read", totalMs: 10 });
  provider.forceFlush();
  const names = spy.metrics.map((point) => point.name);
  expect(names).toContain("tool.total.duration");
});

test("logs are emitted only when logs are enabled", () => {
  const off = spyExporter();
  const quiet = createTelemetryProvider(resolveTelemetryConfig({ DANACO_CODE_CLI_TELEMETRY_ENABLED: "true" }), { exporter: off.exporter });
  quiet.logger().error("boom");
  expect(off.logs).toHaveLength(0);

  const on = spyExporter();
  const loud = createTelemetryProvider(
    resolveTelemetryConfig({ DANACO_CODE_CLI_TELEMETRY_ENABLED: "true", DANACO_CODE_CLI_TELEMETRY_LOGS_ENABLED: "true", DANACO_CODE_CLI_TELEMETRY_LOG_LEVEL: "info" }),
    { exporter: on.exporter },
  );
  loud.logger().info("hello");
  expect(on.logs.map((record) => record.body)).toEqual(["hello"]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
