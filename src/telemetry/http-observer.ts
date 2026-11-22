// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: telemetry/http-observer (sektor telemetrii Danaco Code).
// Odpowiedzialność: moduł przekształca obserwacje transportu żądań do modelu w sygnały telemetrii.
//   Czas trwania każdej próby żądania trafia do histogramu, liczba prób do licznika z etykietą
//   wyniku, zużycie tokenów odpowiedzi do licznika z etykietą rodzaju, a opis próby do śladu sesji
//   jako span kliencki. Moduł wyłącznie odbiera obserwacje i nie zmienia zachowania transportu.
// Zależności: typy obserwacji transportu z warstwy SDK, miernik oraz ślad sesji telemetrii.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { TransportObservation, TransportObserver, TransportUsage } from "../sdk/transport.ts";
import { METRIC_NAMES } from "./metrics.ts";
import type { Counter, Histogram, Meter } from "./metrics.ts";
import type { SessionTrace } from "./session-trace.ts";

/**
 * Opcje konstrukcji warstwy odczytu żądań do modelu. Pole `enabled` włącza rejestrację metryk, a
 * pole `trace` wskazuje ślad sesji otrzymujący spany żądań; pominięcie śladu wyłącza spany.
 */
interface HttpObserverOptions {
  readonly enabled?: boolean;
  readonly trace?: SessionTrace;
}

/**
 * Wyznacza klasę kodu odpowiedzi do etykiety metryki.
 *
 * @param status Kod odpowiedzi albo wartość nieokreślona przy błędzie połączenia.
 * @returns Klasa kodu w postaci `2xx`, `4xx` i podobnych albo `none`, gdy odpowiedzi nie było.
 */
function statusClass(status: number | undefined): string {
  return status === undefined ? "none" : `${Math.trunc(status / 100)}xx`;
}

/**
 * Warstwa odczytu obserwacji transportu rejestrująca czas trwania prób, ich liczbę i zużycie
 * tokenów odpowiedzi. Implementuje interfejs obserwatora transportu.
 */
class HttpClientObserver implements TransportObserver {
  readonly #enabled: boolean;
  readonly #trace: SessionTrace | undefined;
  readonly #duration: Histogram;
  readonly #requests: Counter;
  readonly #tokens: Counter;

  /**
   * Tworzy warstwę odczytu i rejestruje instrumenty w mierniku.
   *
   * @param meter Miernik, w którym rejestrowane są instrumenty.
   * @param options Opcje konfiguracji warstwy.
   */
  constructor(meter: Meter, options: HttpObserverOptions = {}) {
    this.#enabled = options.enabled ?? true;
    this.#trace = options.trace;
    this.#duration = meter.histogram(METRIC_NAMES.httpClientDuration);
    this.#requests = meter.counter(METRIC_NAMES.httpClientRequests);
    this.#tokens = meter.counter(METRIC_NAMES.httpClientTokens);
  }

  /**
   * Rejestruje próbę żądania: czas trwania w histogramie, licznik prób oraz span kliencki.
   *
   * @param observation Obserwacja próby żądania.
   */
  request(observation: TransportObservation): void {
    if (this.#enabled) {
      const labels = { method: observation.method.toUpperCase(), status_class: statusClass(observation.status), outcome: observation.outcome };
      this.#duration.record(observation.durationMs, labels);
      this.#requests.add(1, labels);
    }
    this.#trace?.http(observation);
  }

  /**
   * Rejestruje zużycie tokenów z treści odpowiedzi.
   *
   * @param usage Zużycie tokenów odczytane z odpowiedzi.
   */
  usage(usage: TransportUsage): void {
    if (!this.#enabled) return;
    const add = (type: string, value: number | undefined): void => {
      if (value !== undefined && value > 0) this.#tokens.add(value, { type });
    };
    add("input", usage.inputTokens);
    add("output", usage.outputTokens);
    add("cache_read", usage.cacheReadTokens);
    add("cache_creation", usage.cacheCreationTokens);
  }
}

export { HttpClientObserver, statusClass };
export type { HttpObserverOptions };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
