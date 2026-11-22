// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: telemetry/tool-metrics-bridge (sektor telemetrii Danaco Code).
// Odpowiedzialność: moduł odwzorowuje pomiary wykonania narzędzi na metryki telemetrii. Czas
//   oczekiwania w kolejce, czas wykonania oraz czas łączny są rejestrowane jako histogramy, a błędy
//   narzędzi jako licznik. Wejście ma postać strukturalną i jest niezależne od konkretnej
//   implementacji narzędzi.
// Zależności: nazwy metryk oraz typy licznika, histogramu i miernika z modułu mierników telemetrii.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { METRIC_NAMES } from "./metrics.ts";
import type { Counter, Histogram, Meter } from "./metrics.ts";

/**
 * Pojedynczy pomiar wykonania narzędzia. Pole `tool` zawiera nazwę narzędzia. Opcjonalne pola
 * `queuedMs`, `runMs` oraz `totalMs` podają odpowiednio czas oczekiwania w kolejce, czas wykonania
 * oraz czas łączny. Opcjonalne pole `error` sygnalizuje zakończenie wykonania błędem.
 */
interface ToolSample {
  readonly tool: string;
  readonly queuedMs?: number;
  readonly runMs?: number;
  readonly totalMs?: number;
  readonly error?: boolean;
}

/**
 * Opcje konstrukcji warstwy odczytu metryk narzędzi. Pole `enabled` włącza przetwarzanie; jego
 * pominięcie oznacza przetwarzanie włączone.
 */
interface ToolMetricsBridgeOptions {
  readonly enabled?: boolean;
}

/**
 * Warstwa odczytu metryk narzędzi rejestrująca czasy wykonania jako histogramy oraz błędy jako
 * licznik. Przetwarzanie można wyłączyć konfiguracją.
 */
class ToolMetricsBridge {
  readonly #enabled: boolean;
  readonly #queued: Histogram;
  readonly #run: Histogram;
  readonly #total: Histogram;
  readonly #errors: Counter;

  /**
   * Tworzy warstwę odczytu metryk narzędzi i rejestruje histogramy czasów oraz licznik błędów.
   *
   * @param meter Miernik, w którym rejestrowane są instrumenty.
   * @param options Opcje konfiguracji warstwy.
   */
  constructor(meter: Meter, options: ToolMetricsBridgeOptions = {}) {
    this.#enabled = options.enabled ?? true;
    this.#queued = meter.histogram(METRIC_NAMES.toolQueuedMs);
    this.#run = meter.histogram(METRIC_NAMES.toolRunMs);
    this.#total = meter.histogram(METRIC_NAMES.toolTotalMs);
    this.#errors = meter.counter(METRIC_NAMES.toolError);
  }

  /**
   * Rejestruje pomiar wykonania narzędzia, aktualizując histogramy obecnych czasów oraz licznik
   * błędów. Gdy przetwarzanie jest wyłączone, pomiar jest pomijany.
   *
   * @param sample Pomiar wykonania narzędzia.
   */
  record(sample: ToolSample): void {
    if (!this.#enabled) return;
    const labels = { tool: sample.tool };
    if (sample.queuedMs !== undefined) this.#queued.record(sample.queuedMs, labels);
    if (sample.runMs !== undefined) this.#run.record(sample.runMs, labels);
    if (sample.totalMs !== undefined) this.#total.record(sample.totalMs, labels);
    if (sample.error === true) this.#errors.add(1, labels);
  }
}

export { ToolMetricsBridge };
export type { ToolSample, ToolMetricsBridgeOptions };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
