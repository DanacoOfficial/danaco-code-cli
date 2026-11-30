// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: telemetry/logger (sektor telemetrii Danaco Code).
// Odpowiedzialność: moduł udostępnia logger strukturalny zgodny z interfejsem logera warstwy SDK.
//   Logger odrzuca wpisy o wadze niższej niż skonfigurowany próg, buduje z pozostałych wpisów
//   rekordy dziennika wzbogacone o powiązanie ze śladem i przekazuje je do wstrzykniętego odbiorcy.
//   Gdy dzienniki są wyłączone, wykorzystywany jest logger pusty o zerowym koszcie.
// Zależności: zbiór poziomów dziennika i logger pusty z warstwy SDK oraz procedura budowy rekordu
//   dziennika z modułu rekordu dziennika telemetrii.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { LOG_LEVELS, noopLogger } from "../sdk/log.ts";
import type { Logger, LogLevel } from "../sdk/log.ts";
import { makeLogRecord } from "./log.ts";
import type { Attributes, LogRecord, Severity } from "./log.ts";

/**
 * Powiązanie rekordu dziennika ze śladem. Pole `traceId` zawiera identyfikator śladu, a pole
 * `spanId` identyfikator spanu; oba są opcjonalne i obecne, gdy aktywny jest span.
 */
interface TraceLink {
  readonly traceId?: string;
  readonly spanId?: string;
}

/**
 * Opcje konstrukcji logera strukturalnego.
 *
 * Pole `level` ustala próg wagi. Pole `emit` wskazuje odbiorcę gotowych rekordów. Pole `maskSecrets`
 * włącza maskowanie atrybutów sekretnych. Pole `now` pozwala wstrzyknąć źródło czasu, a
 * `traceContext` procedurę dostarczającą bieżące powiązanie ze śladem.
 */
interface StructuredLoggerOptions {
  readonly level: LogLevel;
  readonly emit: (record: LogRecord) => void;
  readonly maskSecrets?: boolean;
  readonly now?: () => number;
  readonly traceContext?: () => TraceLink | undefined;
}

/** Odwzorowanie wagi rekordu dziennika na odpowiadający jej poziom dziennika warstwy SDK. */
const SEVERITY_LEVEL: Readonly<Record<Severity, LogLevel>> = { debug: "debug", info: "info", warn: "warn", error: "error" };

/**
 * Konwertuje dowolną wartość na napis odporny na błędy serializacji.
 *
 * @param value Wartość do przekształcenia.
 * @returns Reprezentacja tekstowa wartości; w razie błędu serializacji wartość przekształcona
 *   bezpośrednio na napis.
 */
function safeString(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

/**
 * Przekształca dodatkowe argumenty wpisu w atrybuty dziennika.
 *
 * @param rest Lista dodatkowych argumentów wpisu.
 * @returns Mapa atrybutów z połączoną reprezentacją argumentów albo wartość nieokreślona, gdy
 *   lista jest pusta.
 */
function restToAttributes(rest: unknown[]): Attributes | undefined {
  if (rest.length === 0) return undefined;
  return { "log.args": rest.map(safeString).join(" ") };
}

/**
 * Logger strukturalny budujący rekordy dziennika i przekazujący je do odbiorcy. Filtruje wpisy
 * progiem wagi oraz dołącza powiązanie ze śladem, gdy jest dostępne.
 */
class StructuredLogger implements Logger {
  readonly #threshold: number;
  readonly #emit: (record: LogRecord) => void;
  readonly #mask: boolean;
  readonly #now: () => number;
  readonly #traceContext: (() => TraceLink | undefined) | undefined;

  /**
   * Tworzy logger strukturalny na podstawie opcji.
   *
   * @param options Opcje konfiguracji logera obejmujące próg wagi, odbiorcę rekordów oraz zależności
   *   maskowania, czasu i powiązania ze śladem.
   */
  constructor(options: StructuredLoggerOptions) {
    this.#threshold = LOG_LEVELS[options.level];
    this.#emit = options.emit;
    this.#mask = options.maskSecrets ?? true;
    this.#now = options.now ?? Date.now;
    this.#traceContext = options.traceContext;
  }

  /**
   * Buduje i wysyła rekord dziennika, o ile waga wpisu nie jest niższa niż próg.
   *
   * @param severity Waga wpisu.
   * @param body Treść wpisu.
   * @param attributes Opcjonalne atrybuty wpisu.
   */
  log(severity: Severity, body: string, attributes?: Attributes): void {
    if (LOG_LEVELS[SEVERITY_LEVEL[severity]] > this.#threshold) return;
    const link = this.#traceContext?.();
    this.#emit(
      makeLogRecord({
        severity,
        body,
        maskSecrets: this.#mask,
        now: this.#now,
        ...(attributes !== undefined ? { attributes } : {}),
        ...(link?.traceId !== undefined ? { traceId: link.traceId } : {}),
        ...(link?.spanId !== undefined ? { spanId: link.spanId } : {}),
      }),
    );
  }

  /**
   * Rejestruje wpis o wadze błędu.
   *
   * @param message Treść wpisu.
   * @param rest Dodatkowe argumenty dołączane jako atrybuty wpisu.
   */
  error(message: string, ...rest: unknown[]): void {
    this.log("error", message, restToAttributes(rest));
  }

  /**
   * Rejestruje wpis o wadze ostrzeżenia.
   *
   * @param message Treść wpisu.
   * @param rest Dodatkowe argumenty dołączane jako atrybuty wpisu.
   */
  warn(message: string, ...rest: unknown[]): void {
    this.log("warn", message, restToAttributes(rest));
  }

  /**
   * Rejestruje wpis o wadze informacyjnej.
   *
   * @param message Treść wpisu.
   * @param rest Dodatkowe argumenty dołączane jako atrybuty wpisu.
   */
  info(message: string, ...rest: unknown[]): void {
    this.log("info", message, restToAttributes(rest));
  }

  /**
   * Rejestruje wpis o wadze diagnostycznej.
   *
   * @param message Treść wpisu.
   * @param rest Dodatkowe argumenty dołączane jako atrybuty wpisu.
   */
  debug(message: string, ...rest: unknown[]): void {
    this.log("debug", message, restToAttributes(rest));
  }
}

export { StructuredLogger, noopLogger, restToAttributes };
export type { StructuredLoggerOptions, TraceLink };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
