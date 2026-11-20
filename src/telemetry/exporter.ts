// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: telemetry/exporter (sektor telemetrii Danaco Code).
// Odpowiedzialność: moduł definiuje interfejs eksportera telemetrii oraz jego złożenia: eksporter
//   pusty o zerowym koszcie, eksporter zbiorczy rozgłaszający sygnały do wielu eksporterów oraz
//   fabrykę budującą zestaw eksporterów na podstawie konfiguracji. Eksportery przyjmują dzienniki,
//   spany i metryki oraz obsługują wymuszenie zrzutu i zamknięcie.
// Zależności: typ konfiguracji telemetrii, rekord dziennika, punkt metryki oraz span z odpowiednich
//   modułów warstwy telemetrii, a także eksportery strumienia diagnostycznego i plikowy JSONL.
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
 * pole `append` procedurę dopisywania wierszy wykorzystywaną przez eksporter plikowy JSONL.
 */
interface ExporterDeps {
  readonly consoleSink?: Sink;
  readonly append?: (path: string, line: string) => void;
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
 * Buduje eksporter na podstawie listy eksporterów wskazanej w konfiguracji. Rozpoznawane są eksporter
 * strumienia diagnostycznego oraz eksporter plikowy JSONL; pozostałe nazwy są pomijane.
 *
 * @param config Konfiguracja telemetrii wskazująca aktywne eksportery i ich parametry.
 * @param deps Zależności pozwalające wstrzyknąć odbiorcę wierszy oraz procedurę dopisywania.
 * @returns Eksporter zbiorczy złożony z eksporterów wskazanych w konfiguracji.
 */
function exporterFromConfig(config: TelemetryConfig, deps: ExporterDeps = {}): Exporter {
  const built: Exporter[] = [];
  for (const name of config.exporters) {
    if (name === "console") built.push(consoleExporter(config, deps.consoleSink !== undefined ? { sink: deps.consoleSink } : {}));
    else if (name === "jsonl") built.push(jsonlExporter(config, deps.append !== undefined ? { append: deps.append } : {}));
  }
  return compositeExporter(built);
}

export { noopExporter, compositeExporter, exporterFromConfig };
export type { Exporter, Sink, ExporterDeps };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
