// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: telemetry/diagnostics-bridge (sektor telemetrii Danaco Code).
// Odpowiedzialność: moduł odwzorowuje dane diagnostyczne na sygnały telemetrii. Wpisy błędów oraz
//   alerty są zapisywane jako rekordy dziennika, a operacje przekraczające próg czasu jako próbki
//   histogramu czasu trwania. Wejścia mają postać strukturalną, dzięki czemu warstwa nie zależy od
//   konkretnej implementacji podsystemu diagnostyki.
// Zależności: procedura budowy rekordu dziennika wraz z typem wagi z modułu rekordu dziennika oraz
//   nazwy metryk i typy miernika i histogramu z modułu mierników telemetrii.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { makeLogRecord } from "./log.ts";
import type { LogRecord, Severity } from "./log.ts";
import { METRIC_NAMES } from "./metrics.ts";
import type { Histogram, Meter } from "./metrics.ts";

/**
 * Dane wejściowe wpisu błędu. Pole `message` zawiera treść błędu, opcjonalne pole `code` jego kod, a
 * opcjonalne pole `at` znacznik czasu wystąpienia.
 */
interface ErrorEntryInput {
  readonly message: string;
  readonly code?: string;
  readonly at?: number;
}

/**
 * Dane wejściowe operacji przekraczającej próg czasu. Pole `name` zawiera nazwę operacji, a pole
 * `durationMs` zmierzony czas trwania w milisekundach.
 */
interface SlowOperationInput {
  readonly name: string;
  readonly durationMs: number;
}

/**
 * Dane wejściowe alertu. Pole `text` zawiera treść alertu, pole `level` jego wagę, a opcjonalne pole
 * `at` znacznik czasu wystąpienia.
 */
interface AlertInput {
  readonly text: string;
  readonly level: Severity;
  readonly at?: number;
}

/**
 * Opcje konstrukcji warstwy odczytu diagnostyki.
 *
 * Pole `emit` wskazuje odbiorcę rekordów dziennika, a `meter` miernik rejestrujący histogram czasu
 * operacji. Pole `enabled` włącza przetwarzanie, `maskSecrets` włącza maskowanie atrybutów
 * sekretnych, a `now` wstrzykuje źródło czasu.
 */
interface DiagnosticsBridgeOptions {
  readonly emit: (record: LogRecord) => void;
  readonly meter: Meter;
  readonly enabled?: boolean;
  readonly maskSecrets?: boolean;
  readonly now?: () => number;
}

/**
 * Warstwa odczytu diagnostyki zapisująca wpisy błędów i alerty jako rekordy dziennika oraz operacje
 * powolne jako próbki histogramu. Przetwarzanie można wyłączyć konfiguracją.
 */
class DiagnosticsBridge {
  readonly #emit: (record: LogRecord) => void;
  readonly #enabled: boolean;
  readonly #maskSecrets: boolean | undefined;
  readonly #now: (() => number) | undefined;
  readonly #slow: Histogram;

  /**
   * Tworzy warstwę odczytu diagnostyki na podstawie opcji i rejestruje histogram czasu operacji.
   *
   * @param options Opcje konfiguracji obejmujące odbiorcę rekordów, miernik oraz zależności
   *   przetwarzania.
   */
  constructor(options: DiagnosticsBridgeOptions) {
    this.#emit = options.emit;
    this.#enabled = options.enabled ?? true;
    this.#maskSecrets = options.maskSecrets;
    this.#now = options.now;
    this.#slow = options.meter.histogram(METRIC_NAMES.slowOperation);
  }

  /**
   * Buduje rekord dziennika o zadanej wadze i treści oraz przekazuje go do odbiorcy.
   *
   * @param severity Waga rekordu dziennika.
   * @param body Treść rekordu dziennika.
   * @param attributes Atrybuty dołączane do rekordu.
   * @param at Opcjonalny znacznik czasu rekordu.
   */
  #log(severity: Severity, body: string, attributes: Record<string, string | number>, at?: number): void {
    this.#emit(
      makeLogRecord({
        severity,
        body,
        attributes,
        ...(at !== undefined ? { timeUnixMs: at } : {}),
        ...(this.#maskSecrets !== undefined ? { maskSecrets: this.#maskSecrets } : {}),
        ...(this.#now !== undefined ? { now: this.#now } : {}),
      }),
    );
  }

  /**
   * Zapisuje wpis błędu jako rekord dziennika o wadze błędu. Gdy przetwarzanie jest wyłączone, wpis
   * jest pomijany.
   *
   * @param entry Dane wejściowe wpisu błędu.
   */
  recordError(entry: ErrorEntryInput): void {
    if (!this.#enabled) return;
    this.#log("error", entry.message, entry.code !== undefined ? { "error.code": entry.code } : {}, entry.at);
  }

  /**
   * Rejestruje czas operacji powolnej jako próbkę histogramu. Gdy przetwarzanie jest wyłączone,
   * operacja jest pomijana.
   *
   * @param operation Dane wejściowe operacji przekraczającej próg czasu.
   */
  recordSlowOperation(operation: SlowOperationInput): void {
    if (!this.#enabled) return;
    this.#slow.record(operation.durationMs, { operation: operation.name });
  }

  /**
   * Zapisuje alert jako rekord dziennika o wadze określonej w danych wejściowych. Gdy przetwarzanie
   * jest wyłączone, alert jest pomijany.
   *
   * @param alert Dane wejściowe alertu.
   */
  recordAlert(alert: AlertInput): void {
    if (!this.#enabled) return;
    this.#log(alert.level, alert.text, { "alert.level": alert.level }, alert.at);
  }
}

export { DiagnosticsBridge };
export type { ErrorEntryInput, SlowOperationInput, AlertInput, DiagnosticsBridgeOptions };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
