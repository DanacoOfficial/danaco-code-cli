// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: telemetry/otlp (sektor telemetrii Danaco Code).
// Odpowiedzialność: moduł koduje dzienniki, metryki i spany do postaci OTLP/JSON, obejmującej
//   struktury resourceLogs, resourceMetrics oraz resourceSpans z atrybutami w formacie klucz-wartość
//   oraz znacznikami czasu wyrażonymi w nanosekundach. Kodowanie nie korzysta z zależności
//   zewnętrznych.
// Zależności: typy atrybutów i rekordu dziennika, punktu metryki, zasobu oraz spanu z odpowiednich
//   modułów warstwy telemetrii.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { Attributes, AttributeValue, LogRecord } from "./log.ts";
import type { MetricPoint } from "./metrics.ts";
import type { Resource } from "./resource.ts";
import type { Span } from "./trace.ts";

/** Wersja schematu kodowania OTLP/JSON realizowanego przez moduł. */
const SCHEMA_VERSION = 1;

/**
 * Konwertuje znacznik czasu w milisekundach na łańcuch nanosekund wymagany przez kodowanie OTLP.
 *
 * @param ms Znacznik czasu w milisekundach ery uniksowej.
 * @returns Znacznik czasu w nanosekundach w postaci łańcucha znaków.
 */
function toUnixNano(ms: number): string {
  return String(Math.round(ms * 1e6));
}

/**
 * Koduje pojedynczą wartość atrybutu do postaci typowanej zgodnej z OTLP.
 *
 * @param value Wartość atrybutu: logiczna, tekstowa albo liczbowa.
 * @returns Obiekt z polem odpowiadającym typowi wartości; liczby całkowite są kodowane jako łańcuch.
 */
function encodeValue(value: AttributeValue): Record<string, unknown> {
  if (typeof value === "boolean") return { boolValue: value };
  if (typeof value === "string") return { stringValue: value };
  return Number.isInteger(value) ? { intValue: String(value) } : { doubleValue: value };
}

/**
 * Koduje mapę atrybutów do listy par klucz-wartość w formacie OTLP.
 *
 * @param attributes Mapa atrybutów do zakodowania.
 * @returns Lista obiektów zawierających klucz oraz zakodowaną wartość atrybutu.
 */
function encodeAttributes(attributes: Attributes): Array<Record<string, unknown>> {
  return Object.entries(attributes).map(([key, value]) => ({ key, value: encodeValue(value) }));
}

/**
 * Koduje zasób telemetrii do postaci OTLP zawierającej jego atrybuty.
 *
 * @param resource Zasób telemetrii do zakodowania.
 * @returns Obiekt zasobu z zakodowanymi atrybutami.
 */
function encodeResource(resource: Resource): Record<string, unknown> {
  return { attributes: encodeAttributes(resource.attributes) };
}

/**
 * Koduje zbiór rekordów dziennika do struktury resourceLogs w formacie OTLP/JSON.
 *
 * @param resource Zasób telemetrii opisujący źródło dzienników.
 * @param records Rekordy dziennika do zakodowania.
 * @returns Obiekt struktury resourceLogs z zakodowanym zasobem i rekordami.
 */
function encodeLogs(resource: Resource, records: readonly LogRecord[]): Record<string, unknown> {
  const logRecords = records.map((record) => ({
    timeUnixNano: toUnixNano(record.timeUnixMs),
    severityNumber: record.severityNumber,
    severityText: record.severity.toUpperCase(),
    body: { stringValue: record.body },
    attributes: encodeAttributes(record.attributes),
    ...(record.traceId !== undefined ? { traceId: record.traceId } : {}),
    ...(record.spanId !== undefined ? { spanId: record.spanId } : {}),
  }));
  return { resourceLogs: [{ resource: encodeResource(resource), scopeLogs: [{ logRecords }] }] };
}

/**
 * Koduje zbiór spanów do struktury resourceSpans w formacie OTLP/JSON.
 *
 * @param resource Zasób telemetrii opisujący źródło spanów.
 * @param spans Spany do zakodowania.
 * @returns Obiekt struktury resourceSpans z zakodowanym zasobem i spanami.
 */
function encodeSpans(resource: Resource, spans: readonly Span[]): Record<string, unknown> {
  const encoded = spans.map((span) => ({
    traceId: span.context.traceId,
    spanId: span.context.spanId,
    ...(span.parentSpanId !== undefined ? { parentSpanId: span.parentSpanId } : {}),
    name: span.name,
    kind: span.kind,
    startTimeUnixNano: toUnixNano(span.startUnixMs),
    ...(span.endUnixMs !== undefined ? { endTimeUnixNano: toUnixNano(span.endUnixMs) } : {}),
    attributes: encodeAttributes(span.attributes),
    events: span.events.map((event) => ({ timeUnixNano: toUnixNano(event.timeUnixMs), name: event.name, attributes: encodeAttributes(event.attributes) })),
    status: span.status,
  }));
  return { resourceSpans: [{ resource: encodeResource(resource), scopeSpans: [{ spans: encoded }] }] };
}

/**
 * Koduje pojedynczy punkt metryki do postaci OTLP odpowiedniej dla jego rodzaju.
 *
 * @param point Punkt metryki: chwilowy, sumaryczny albo histogram.
 * @returns Obiekt metryki z zakodowanym rodzajem agregacji i punktem danych.
 */
function encodeMetricPoint(point: MetricPoint): Record<string, unknown> {
  const attributes = encodeAttributes(point.labels);
  if (point.kind === "gauge") return { name: point.name, gauge: { dataPoints: [{ attributes, asDouble: point.value }] } };
  if (point.kind === "sum") return { name: point.name, sum: { isMonotonic: point.monotonic, dataPoints: [{ attributes, asDouble: point.value }] } };
  return { name: point.name, histogram: { dataPoints: [{ attributes, count: point.count, sum: point.sum, min: point.min, max: point.max }] } };
}

/**
 * Koduje zbiór punktów metryk do struktury resourceMetrics w formacie OTLP/JSON.
 *
 * @param resource Zasób telemetrii opisujący źródło metryk.
 * @param points Punkty metryk do zakodowania.
 * @returns Obiekt struktury resourceMetrics z zakodowanym zasobem i metrykami.
 */
function encodeMetrics(resource: Resource, points: readonly MetricPoint[]): Record<string, unknown> {
  return { resourceMetrics: [{ resource: encodeResource(resource), scopeMetrics: [{ metrics: points.map(encodeMetricPoint) }] }] };
}

export { encodeLogs, encodeSpans, encodeMetrics, encodeAttributes, encodeResource, toUnixNano, SCHEMA_VERSION };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
