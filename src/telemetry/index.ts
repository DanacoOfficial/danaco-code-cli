// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: telemetry/index (publiczny punkt wejścia sektora telemetrii Danaco Code).
// Odpowiedzialność: moduł stanowi zbiorczy punkt wejścia warstwy telemetrii i ponownie eksportuje
//   publiczne symbole wszystkich modułów składowych tej warstwy, aby konsumenci korzystali z jednej,
//   stabilnej ścieżki importu zamiast odwoływać się do poszczególnych plików. Zakres obejmuje
//   konfigurację, rekordy i generację dzienników, prymitywy trace, mierniki, eksport, kodowanie
//   OTLP/JSON, warstwy odczytu zdarzeń oraz fasadę providera.
// Zależności: wszystkie moduły sektora telemetrii wymienione w instrukcjach ponownego eksportu
//   poniżej.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

export { resolveTelemetryConfig, KNOWN_EXPORTERS, HEAD_VARIABLE, PREFIX, DEFAULTS } from "./keys.ts";
export type { TelemetryConfig, LogFormat, ExporterName } from "./keys.ts";

export { buildResource } from "./resource.ts";
export type { Resource, ResourceDeps } from "./resource.ts";

export { makeLogRecord, maskAttributes, maskText, isSecretKey, SEVERITY_NUMBER, SEVERITY_TEXT } from "./log.ts";
export type { AttributeValue, Attributes, Severity, LogRecord, LogRecordInput } from "./log.ts";

export { StructuredLogger, noopLogger } from "./logger.ts";
export type { StructuredLoggerOptions, TraceLink } from "./logger.ts";

export { newTraceId, newSpanId, newSpanContext, isValidSpanContext, spanToJson, defaultRandomBytes, toHex } from "./trace.ts";
export type { Span, SpanContext, SpanEvent, SpanStatus, SpanKind, SpanStatusCode, RandomBytes } from "./trace.ts";

export { ContextManager, withSpanContext, ROOT_CONTEXT } from "./context.ts";
export type { TelemetryContext } from "./context.ts";

export { Tracer, INERT_SPAN, INERT_CONTEXT } from "./tracer.ts";
export type { SpanHandle, StartSpanOptions, TracerOptions } from "./tracer.ts";

export { Meter, labelKey, METRIC_NAMES, EMPTY_LABELS } from "./metrics.ts";
export type { Labels, MetricPoint, SumPoint, GaugePoint, HistogramPoint, Counter, Gauge, Histogram } from "./metrics.ts";

export { noopExporter, compositeExporter, maskingExporter, exporterFromConfig } from "./exporter.ts";
export type { Exporter, Sink, ExporterDeps } from "./exporter.ts";

export { otlpExporter, SIGNAL_PATHS } from "./otlp-exporter.ts";
export type { FetchLike, OtlpExporterDeps } from "./otlp-exporter.ts";

export { SessionTrace, DEFAULT_AGENT_TOOLS } from "./session-trace.ts";
export type { SessionTraceOptions, TraceToolSample, TraceHttpSample, TraceRef } from "./session-trace.ts";

export { HttpClientObserver, statusClass } from "./http-observer.ts";
export type { HttpObserverOptions } from "./http-observer.ts";

export { encodeLogs, encodeSpans, encodeMetrics, encodeAttributes, encodeResource, toUnixNano, SCHEMA_VERSION } from "./otlp.ts";

export { jsonlExporter, appendLine } from "./jsonl-exporter.ts";
export type { AppendLine, JsonlExporterDeps } from "./jsonl-exporter.ts";

export { consoleExporter, formatLogText } from "./console-exporter.ts";
export type { ConsoleExporterDeps } from "./console-exporter.ts";

export { EventBridge, eventToLogRecord, severityOfEvent } from "./event-bridge.ts";
export type { EventBridgeOptions } from "./event-bridge.ts";

export { CostBridge } from "./cost-bridge.ts";
export type { CostBridgeOptions } from "./cost-bridge.ts";

export { DiagnosticsBridge } from "./diagnostics-bridge.ts";
export type { ErrorEntryInput, SlowOperationInput, AlertInput, DiagnosticsBridgeOptions } from "./diagnostics-bridge.ts";

export { ToolMetricsBridge } from "./tool-metrics-bridge.ts";
export type { ToolSample, ToolMetricsBridgeOptions } from "./tool-metrics-bridge.ts";

export { createTelemetryProvider, telemetryFromEnv, noopProvider, defaultScheduler } from "./provider.ts";
export type { TelemetryProvider, ProviderDeps, Scheduler } from "./provider.ts";

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
