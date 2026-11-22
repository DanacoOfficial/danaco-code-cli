// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: telemetry/event-bridge (sektor telemetrii Danaco Code).
// Odpowiedzialność: moduł odwzorowuje koperty zdarzeń sesji na rekordy dziennika telemetrii.
//   Warstwa wyłącznie konsumuje zdarzenia i przekazuje powstałe rekordy do wstrzykniętego odbiorcy;
//   nie modyfikuje szyny zdarzeń ani źródłowych zdarzeń sesji.
// Zależności: typ koperty zdarzenia z sektora rdzenia oraz procedura budowy rekordu dziennika wraz z
//   powiązanymi typami z modułu rekordu dziennika telemetrii.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { EnvelopedEvent } from "../core/event.ts";
import { makeLogRecord } from "./log.ts";
import type { Attributes, LogRecord, Severity } from "./log.ts";

/**
 * Opcje konstrukcji warstwy odczytu zdarzeń.
 *
 * Pole `emit` wskazuje odbiorcę powstałych rekordów dziennika. Pole `enabled` włącza przetwarzanie.
 * Pole `maskSecrets` włącza maskowanie atrybutów sekretnych, a `now` wstrzykuje źródło czasu.
 */
interface EventBridgeOptions {
  readonly emit: (record: LogRecord) => void;
  readonly enabled?: boolean;
  readonly maskSecrets?: boolean;
  readonly now?: () => number;
}

/**
 * Wyznacza wagę rekordu dziennika na podstawie typu zdarzenia. Typy wskazujące błąd otrzymują wagę
 * błędu, typy wskazujące ostrzeżenie lub ponowienie wagę ostrzeżenia, a pozostałe wagę informacyjną.
 *
 * @param type Typ zdarzenia.
 * @returns Waga odpowiadająca typowi zdarzenia.
 */
function severityOfEvent(type: string): Severity {
  const lower = type.toLowerCase();
  if (lower.includes("error") || lower.includes("failed") || lower.includes("fault")) return "error";
  if (lower.includes("warn") || lower.includes("retry")) return "warn";
  return "info";
}

/**
 * Buduje atrybuty rekordu dziennika na podstawie pól koperty zdarzenia. Pola opcjonalne koperty są
 * dodawane wyłącznie wtedy, gdy są obecne.
 *
 * @param event Koperta zdarzenia sesji.
 * @returns Atrybuty opisujące zdarzenie, w tym jego numer sekwencyjny oraz identyfikator sesji.
 */
function eventAttributes(event: EnvelopedEvent): Attributes {
  const attributes: Record<string, string | number> = { "event.seq": event.seq, "session.id": event.sessionId };
  if (event.actor !== undefined) attributes["event.actor"] = event.actor;
  if (event.correlationId !== undefined) attributes["event.correlation_id"] = event.correlationId;
  if (event.requestId !== undefined) attributes["event.request_id"] = event.requestId;
  return attributes;
}

/**
 * Odwzorowuje kopertę zdarzenia na rekord dziennika, ustalając wagę, treść, znacznik czasu oraz
 * atrybuty zdarzenia.
 *
 * @param event Koperta zdarzenia sesji.
 * @param options Opcje przetwarzania pozwalające włączyć maskowanie oraz wstrzyknąć źródło czasu.
 * @returns Rekord dziennika odpowiadający zdarzeniu.
 */
function eventToLogRecord(event: EnvelopedEvent, options: { maskSecrets?: boolean; now?: () => number } = {}): LogRecord {
  return makeLogRecord({
    severity: severityOfEvent(event.type),
    body: event.type,
    timeUnixMs: event.wallTs,
    attributes: eventAttributes(event),
    ...(options.maskSecrets !== undefined ? { maskSecrets: options.maskSecrets } : {}),
    ...(options.now !== undefined ? { now: options.now } : {}),
  });
}

/**
 * Warstwa odczytu zdarzeń sesji przekazująca powstałe rekordy dziennika do odbiorcy. Przetwarzanie
 * można wyłączyć konfiguracją; wówczas zdarzenia są pomijane.
 */
class EventBridge {
  readonly #emit: (record: LogRecord) => void;
  readonly #enabled: boolean;
  readonly #maskSecrets: boolean | undefined;
  readonly #now: (() => number) | undefined;

  /**
   * Tworzy warstwę odczytu zdarzeń na podstawie opcji.
   *
   * @param options Opcje konfiguracji obejmujące odbiorcę rekordów oraz zależności przetwarzania.
   */
  constructor(options: EventBridgeOptions) {
    this.#emit = options.emit;
    this.#enabled = options.enabled ?? true;
    this.#maskSecrets = options.maskSecrets;
    this.#now = options.now;
  }

  /**
   * Przetwarza kopertę zdarzenia, budując rekord dziennika i przekazując go do odbiorcy. Gdy
   * przetwarzanie jest wyłączone, zdarzenie jest pomijane.
   *
   * @param event Koperta zdarzenia sesji.
   */
  handleEvent(event: EnvelopedEvent): void {
    if (!this.#enabled) return;
    this.#emit(
      eventToLogRecord(event, {
        ...(this.#maskSecrets !== undefined ? { maskSecrets: this.#maskSecrets } : {}),
        ...(this.#now !== undefined ? { now: this.#now } : {}),
      }),
    );
  }
}

export { EventBridge, eventToLogRecord, severityOfEvent };
export type { EventBridgeOptions };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
