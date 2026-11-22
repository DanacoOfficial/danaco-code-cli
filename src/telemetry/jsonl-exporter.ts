// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: telemetry/jsonl-exporter (sektor telemetrii Danaco Code).
// Odpowiedzialność: moduł udostępnia eksporter plikowy zapisujący dzienniki, spany i metryki w
//   formacie JSONL do odrębnych plików w katalogu eksportu. Pusty katalog eksportu oznacza brak
//   zapisu i skutkuje zwróceniem eksportera obojętnego. Procedura dopisywania jest wstrzykiwalna,
//   co umożliwia testy bez dostępu do systemu plików.
// Zależności: operacje plikowe biblioteki standardowej, procedura łączenia ścieżek, typ eksportera,
//   typ konfiguracji telemetrii oraz serializacja spanu z modułu prymitywów trace.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { closeSync, constants, openSync, writeSync } from "node:fs";
import { join } from "node:path";
import type { Exporter } from "./exporter.ts";
import type { TelemetryConfig } from "./keys.ts";
import { spanToJson } from "./trace.ts";

/** Procedura dopisywania pojedynczego wiersza do pliku wskazanego ścieżką. */
type AppendLine = (path: string, line: string) => void;

/**
 * Zależności eksportera plikowego. Pole `append` pozwala wstrzyknąć własną procedurę dopisywania
 * wierszy; jej pominięcie powoduje użycie procedury domyślnej opartej na operacjach plikowych.
 */
interface JsonlExporterDeps {
  readonly append?: AppendLine;
}

/** Prawa dostępu nadawane plikom eksportu przy ich utworzeniu. */
const FILE_MODE = 0o640;

/** Eksporter obojętny zwracany, gdy katalog eksportu nie został wskazany. */
const INLINE_NOOP: Exporter = {
  exportLogs() {},
  exportSpans() {},
  exportMetrics() {},
  forceFlush() {},
  shutdown() {},
};

/**
 * Dopisuje wiersz do pliku, tworząc plik w razie potrzeby. Błędy otwarcia i zapisu są pochłaniane,
 * aby eksport telemetrii nie przerywał działania procesu nadrzędnego.
 *
 * @param path Ścieżka pliku docelowego.
 * @param line Wiersz do dopisania.
 */
function appendLine(path: string, line: string): void {
  let fd: number;
  try {
    fd = openSync(path, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT, FILE_MODE);
  } catch {
    return;
  }
  try {
    writeSync(fd, line);
  } catch {
    return;
  } finally {
    closeSync(fd);
  }
}

/**
 * Składa eksporter plikowy zapisujący sygnały do plików JSONL w katalogu eksportu.
 *
 * @param config Konfiguracja telemetrii dostarczająca katalog eksportu.
 * @param deps Zależności pozwalające wstrzyknąć procedurę dopisywania wierszy.
 * @returns Eksporter zapisujący dzienniki, spany i metryki do odrębnych plików albo eksporter
 *   obojętny, gdy katalog eksportu nie został wskazany.
 */
function jsonlExporter(config: TelemetryConfig, deps: JsonlExporterDeps = {}): Exporter {
  if (config.exportDir === "") return INLINE_NOOP;
  const append = deps.append ?? appendLine;
  const logsPath = join(config.exportDir, "logs.jsonl");
  const spansPath = join(config.exportDir, "spans.jsonl");
  const metricsPath = join(config.exportDir, "metrics.jsonl");
  return {
    exportLogs(records) {
      for (const record of records) append(logsPath, `${JSON.stringify(record)}\n`);
    },
    exportSpans(spans) {
      for (const span of spans) append(spansPath, `${JSON.stringify(spanToJson(span))}\n`);
    },
    exportMetrics(points) {
      for (const point of points) append(metricsPath, `${JSON.stringify(point)}\n`);
    },
    forceFlush() {},
    shutdown() {},
  };
}

export { jsonlExporter, appendLine };
export type { AppendLine, JsonlExporterDeps };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
