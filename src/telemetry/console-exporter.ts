// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: telemetry/console-exporter (sektor telemetrii Danaco Code).
// Odpowiedzialność: moduł udostępnia eksporter kierujący telemetrię na strumień diagnostyczny.
//   Dzienniki są zapisywane w formacie tekstowym albo w formacie JSON zgodnie z konfiguracją, a
//   spany i metryki zawsze w formacie JSON. Odbiorca wierszy jest wstrzykiwalny i domyślnie zapisuje
//   na standardowy strumień błędów.
// Zależności: typ eksportera i odbiorcy wierszy, typ konfiguracji telemetrii, rekord dziennika oraz
//   serializacja spanu z modułu prymitywów trace.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { Exporter, Sink } from "./exporter.ts";
import type { TelemetryConfig } from "./keys.ts";
import type { LogRecord } from "./log.ts";
import { spanToJson } from "./trace.ts";

/**
 * Zależności eksportera strumienia diagnostycznego. Pole `sink` pozwala wstrzyknąć własnego odbiorcę
 * wierszy; jego pominięcie powoduje zapis na standardowy strumień błędów.
 */
interface ConsoleExporterDeps {
  readonly sink?: Sink;
}

/**
 * Domyślny odbiorca wierszy zapisujący wiersz zakończony znakiem końca linii na standardowy strumień
 * błędów.
 *
 * @param line Wiersz do zapisania.
 */
function defaultSink(line: string): void {
  process.stderr.write(`${line}\n`);
}

/**
 * Formatuje rekord dziennika do postaci tekstowej z wagą, treścią oraz opcjonalnymi atrybutami.
 *
 * @param record Rekord dziennika do sformatowania.
 * @returns Jednowierszowa reprezentacja tekstowa rekordu dziennika.
 */
function formatLogText(record: LogRecord): string {
  const attributes = Object.keys(record.attributes).length > 0 ? ` ${JSON.stringify(record.attributes)}` : "";
  return `[${record.severity.toUpperCase()}] ${record.body}${attributes}`;
}

/**
 * Składa eksporter kierujący sygnały telemetrii na strumień diagnostyczny.
 *
 * @param config Konfiguracja telemetrii określająca format zapisu dzienników.
 * @param deps Zależności pozwalające wstrzyknąć odbiorcę wierszy.
 * @returns Eksporter zapisujący dzienniki, spany i metryki na strumień diagnostyczny.
 */
function consoleExporter(config: TelemetryConfig, deps: ConsoleExporterDeps = {}): Exporter {
  const sink = deps.sink ?? defaultSink;
  const asText = config.logFormat === "text";
  return {
    exportLogs(records) {
      for (const record of records) sink(asText ? formatLogText(record) : JSON.stringify(record));
    },
    exportSpans(spans) {
      for (const span of spans) sink(JSON.stringify(spanToJson(span)));
    },
    exportMetrics(points) {
      for (const point of points) sink(JSON.stringify(point));
    },
    forceFlush() {},
    shutdown() {},
  };
}

export { consoleExporter, formatLogText };
export type { ConsoleExporterDeps };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
