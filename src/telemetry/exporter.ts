// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: telemetry/exporter (sektor telemetrii Danaco Code).
// Odpowiedzialność: moduł definiuje interfejs eksportera telemetrii oraz jego złożenia: eksporter
//   pusty o zerowym koszcie, eksporter zbiorczy rozgłaszający sygnały do wielu eksporterów oraz
//   fabrykę budującą zestaw eksporterów na podstawie konfiguracji. Eksportery przyjmują dzienniki,
//   spany i metryki oraz obsługują wymuszenie zrzutu i zamknięcie. Moduł udostępnia także
//   opakowanie maskujące dane wrażliwe, które stosuje się przed przekazaniem sygnałów do dowolnego
//   eksportera.
// Zależności: typ konfiguracji telemetrii, rekord dziennika, punkt metryki oraz span z odpowiednich
//   modułów warstwy telemetrii, procedury maskowania z modułu rekordu dziennika, a także
//   eksportery strumienia diagnostycznego, plikowy JSONL i sieciowy OTLP.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { TelemetryConfig } from "./keys.ts";
import type { LogRecord } from "./log.ts";
import type { MetricPoint } from "./metrics.ts";
import type { Span } from "./trace.ts";
import { consoleExporter } from "./console-exporter.ts";
import { jsonlExporter } from "./jsonl-exporter.ts";
import { isSecretKey, MASK, maskAttributes, maskText } from "./log.ts";
import { otlpExporter } from "./otlp-exporter.ts";
import type { FetchLike } from "./otlp-exporter.ts";
import type { Resource } from "./resource.ts";

/** Odbiorca pojedynczego wiersza tekstu przeznaczonego do zapisu lub wyświetlenia. */
type Sink = (line: string) => void;

/**
 * Interfejs eksportera telemetrii. Metody `exportLogs`, `exportSpans` oraz `exportMetrics` przyjmują
 * odpowiednio dzienniki, spany i metryki. Metoda `forceFlush` wymusza natychmiastowy zrzut, a
 * `shutdown` kończy pracę eksportera. Każda metoda może działać synchronicznie albo asynchronicznie.
 */
interface Exporter {
  exportLogs(records: readonly LogRecord[]): void | Promise<void>;
  exportSpans(spans: readonly Span[]): void | Promise<void>;
  exportMetrics(points: readonly MetricPoint[]): void | Promise<void>;
  forceFlush(): void | Promise<void>;
  shutdown(): void | Promise<void>;
}

/**
 * Zależności fabryki eksporterów.
 *
 * Pole `consoleSink` pozwala wstrzyknąć odbiorcę wierszy eksportera strumienia diagnostycznego, a
 * pole `append` procedurę dopisywania wierszy wykorzystywaną przez eksporter plikowy JSONL. Pola
 * `resource` i `fetch` dostarczają odpowiednio zasób telemetrii oraz funkcję wykonującą żądania
 * eksportera sieciowego OTLP.
 */
interface ExporterDeps {
  readonly consoleSink?: Sink;
  readonly append?: (path: string, line: string) => void;
  readonly resource?: Resource;
  readonly fetch?: FetchLike;
}

/** Eksporter pusty, którego wszystkie metody nie wywołują żadnego efektu. */
const noopExporter: Exporter = {
  exportLogs() {},
  exportSpans() {},
  exportMetrics() {},
  forceFlush() {},
  shutdown() {},
};

/**
 * Składa eksporter zbiorczy rozgłaszający każdy sygnał do wszystkich eksporterów składowych.
 * Eksportery puste są pomijane; dla pustej listy zwracany jest eksporter pusty, a dla listy
 * jednoelementowej jej jedyny element.
 *
 * @param exporters Lista eksporterów składowych.
 * @returns Eksporter rozgłaszający sygnały do eksporterów składowych.
 */
function compositeExporter(exporters: readonly Exporter[]): Exporter {
  const targets = exporters.filter((exporter) => exporter !== noopExporter);
  if (targets.length === 0) return noopExporter;
  if (targets.length === 1) return targets[0] as Exporter;
  return {
    exportLogs: (records) => void targets.forEach((target) => target.exportLogs(records)),
    exportSpans: (spans) => void targets.forEach((target) => target.exportSpans(spans)),
    exportMetrics: (points) => void targets.forEach((target) => target.exportMetrics(points)),
    forceFlush: () => void targets.forEach((target) => target.forceFlush()),
    shutdown: () => void targets.forEach((target) => target.shutdown()),
  };
}

/**
 * Opakowuje eksporter tak, aby każdy sygnał przed przekazaniem był pozbawiony danych wrażliwych.
 * Maskowaniu podlegają treść i atrybuty rekordów dziennika, nazwy, atrybuty, zdarzenia i opisy
 * statusu spanów oraz wartości etykiet metryk. Dla eksportera pustego zwracany jest on sam.
 *
 * @param inner Eksporter docelowy otrzymujący sygnały po zamaskowaniu.
 * @returns Eksporter maskujący sygnały przed eksportem.
 */
function maskingExporter(inner: Exporter): Exporter {
  if (inner === noopExporter) return inner;
  const maskLabels = (labels: Readonly<Record<string, string>>): Readonly<Record<string, string>> => {
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(labels)) out[key] = isSecretKey(key) ? MASK : maskText(value);
    return out;
  };
  const maskSpan = (span: Span): Span => ({
    ...span,
    name: maskText(span.name),
    attributes: maskAttributes(span.attributes, true),
    events: span.events.map((event) => ({ ...event, name: maskText(event.name), attributes: maskAttributes(event.attributes, true) })),
    status: span.status.message !== undefined ? { code: span.status.code, message: maskText(span.status.message) } : span.status,
  });
  return {
    exportLogs: (records) => inner.exportLogs(records.map((record) => ({ ...record, body: maskText(record.body), attributes: maskAttributes(record.attributes, true) }))),
    exportSpans: (spans) => inner.exportSpans(spans.map(maskSpan)),
    exportMetrics: (points) => inner.exportMetrics(points.map((point) => ({ ...point, labels: maskLabels(point.labels) }))),
    forceFlush: () => inner.forceFlush(),
    shutdown: () => inner.shutdown(),
  };
}

/**
 * Buduje eksporter na podstawie listy eksporterów wskazanej w konfiguracji. Rozpoznawane są eksporter
 * strumienia diagnostycznego, eksporter plikowy JSONL oraz eksporter sieciowy OTLP, który wymaga
 * adresu odbiornika; pozostałe nazwy są pomijane. Gdy w konfiguracji włączono maskowanie, eksporter
 * wynikowy maskuje dane wrażliwe przed przekazaniem sygnałów.
 *
 * @param config Konfiguracja telemetrii wskazująca aktywne eksportery i ich parametry.
 * @param deps Zależności pozwalające wstrzyknąć odbiorcę wierszy, procedurę dopisywania, zasób i
 *   funkcję wykonującą żądania sieciowe.
 * @returns Eksporter zbiorczy złożony z eksporterów wskazanych w konfiguracji.
 */
function exporterFromConfig(config: TelemetryConfig, deps: ExporterDeps = {}): Exporter {
  const built: Exporter[] = [];
  for (const name of config.exporters) {
    if (name === "console") built.push(consoleExporter(config, deps.consoleSink !== undefined ? { sink: deps.consoleSink } : {}));
    else if (name === "jsonl") built.push(jsonlExporter(config, deps.append !== undefined ? { append: deps.append } : {}));
    else if (name === "otlp" && config.endpoint !== "") {
      built.push(otlpExporter(config, deps.resource ?? { attributes: {} }, deps.fetch !== undefined ? { fetch: deps.fetch } : {}));
    }
  }
  const composed = compositeExporter(built);
  return config.maskSecrets ? maskingExporter(composed) : composed;
}

export { noopExporter, compositeExporter, maskingExporter, exporterFromConfig };
export type { Exporter, Sink, ExporterDeps };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
