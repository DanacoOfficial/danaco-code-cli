// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: telemetry/cost-bridge (sektor telemetrii Danaco Code).
// Odpowiedzialność: moduł odwzorowuje skumulowany widok księgi kosztów na liczniki telemetrii.
//   Warstwa odczytuje narastające sumy kosztu oraz zużycia tokenów i zapisuje ich przyrosty jako
//   wartości liczników, dzięki czemu metryki odzwierciedlają zmiany między kolejnymi odczytami.
//   Warstwa wyłącznie odczytuje widok księgi i nie modyfikuje jej stanu.
// Zależności: typ widoku kosztów z sektora rdzenia oraz nazwy metryk i typy licznika i miernika z
//   modułu mierników telemetrii.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { CostView } from "../core/cost-ledger.ts";
import { METRIC_NAMES } from "./metrics.ts";
import type { Counter, Meter } from "./metrics.ts";

/**
 * Opcje konstrukcji warstwy odczytu kosztów. Pole `enabled` włącza przetwarzanie; jego pominięcie
 * oznacza przetwarzanie włączone.
 */
interface CostBridgeOptions {
  readonly enabled?: boolean;
}

/**
 * Wyznacza nieujemny przyrost wartości narastającej między odczytami.
 *
 * @param current Bieżąca wartość narastająca.
 * @param last Wartość z poprzedniego odczytu.
 * @returns Różnica wartości, gdy jest dodatnia, w przeciwnym razie zero.
 */
function delta(current: number, last: number): number {
  const diff = current - last;
  return diff > 0 ? diff : 0;
}

/**
 * Warstwa odczytu kosztów zapisująca przyrosty kosztu oraz zużycia tokenów jako wartości liczników.
 * Dla każdej mierzonej wielkości utrzymywana jest ostatnia odczytana wartość, co pozwala wyznaczać
 * przyrosty między kolejnymi wywołaniami.
 */
class CostBridge {
  readonly #enabled: boolean;
  readonly #cost: Counter;
  readonly #input: Counter;
  readonly #output: Counter;
  readonly #cacheRead: Counter;
  readonly #cacheCreation: Counter;
  #lastCost = 0;
  #lastInput = 0;
  #lastOutput = 0;
  #lastCacheRead = 0;
  #lastCacheCreation = 0;

  /**
   * Tworzy warstwę odczytu kosztów i rejestruje liczniki kosztu oraz zużycia tokenów.
   *
   * @param meter Miernik, w którym rejestrowane są liczniki.
   * @param options Opcje konfiguracji warstwy.
   */
  constructor(meter: Meter, options: CostBridgeOptions = {}) {
    this.#enabled = options.enabled ?? true;
    this.#cost = meter.counter(METRIC_NAMES.costUsage);
    this.#input = meter.counter(METRIC_NAMES.tokenInput);
    this.#output = meter.counter(METRIC_NAMES.tokenOutput);
    this.#cacheRead = meter.counter(METRIC_NAMES.tokenCacheRead);
    this.#cacheCreation = meter.counter(METRIC_NAMES.tokenCacheCreation);
  }

  /**
   * Zapisuje przyrosty kosztu oraz zużycia tokenów na podstawie skumulowanego widoku księgi kosztów
   * i aktualizuje zapamiętane wartości ostatniego odczytu. Gdy przetwarzanie jest wyłączone, widok
   * jest pomijany.
   *
   * @param view Skumulowany widok księgi kosztów.
   */
  record(view: CostView): void {
    if (!this.#enabled) return;
    this.#cost.add(delta(view.totalUsd, this.#lastCost));
    this.#input.add(delta(view.totals.inputTokens, this.#lastInput));
    this.#output.add(delta(view.totals.outputTokens, this.#lastOutput));
    this.#cacheRead.add(delta(view.totals.cacheReadInputTokens, this.#lastCacheRead));
    this.#cacheCreation.add(delta(view.totals.cacheCreationInputTokens, this.#lastCacheCreation));
    this.#lastCost = view.totalUsd;
    this.#lastInput = view.totals.inputTokens;
    this.#lastOutput = view.totals.outputTokens;
    this.#lastCacheRead = view.totals.cacheReadInputTokens;
    this.#lastCacheCreation = view.totals.cacheCreationInputTokens;
  }
}

export { CostBridge };
export type { CostBridgeOptions };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
