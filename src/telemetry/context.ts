// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: telemetry/context (sektor telemetrii Danaco Code).
// Odpowiedzialność: moduł przechowuje aktywny kontekst telemetrii, w szczególności kontekst
//   aktywnego spanu, i propaguje go wzdłuż łańcucha wywołań asynchronicznych za pomocą magazynu
//   lokalnego wątku asynchronicznego. Dzięki temu rekordy dziennika oraz nowe spany mogą uzyskać
//   identyfikatory nadrzędnego spanu bez jawnego przekazywania ich w sygnaturach funkcji.
// Zależności: magazyn lokalny wątku asynchronicznego z biblioteki standardowej oraz typ kontekstu
//   spanu z modułu prymitywów trace.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { AsyncLocalStorage } from "node:async_hooks";
import type { SpanContext } from "./trace.ts";

/**
 * Kontekst telemetrii propagowany wzdłuż wywołań asynchronicznych. Pole `spanContext` zawiera
 * kontekst aktywnego spanu albo pozostaje nieokreślone, gdy żaden span nie jest aktywny.
 */
interface TelemetryContext {
  readonly spanContext?: SpanContext;
}

/** Kontekst pusty stanowiący wartość bazową, gdy magazyn lokalny nie zawiera żadnego kontekstu. */
const ROOT_CONTEXT: TelemetryContext = {};

/**
 * Tworzy nowy kontekst będący kopią kontekstu wejściowego z ustawionym kontekstem aktywnego spanu.
 *
 * @param context Kontekst bazowy, którego pozostałe pola są zachowywane.
 * @param spanContext Kontekst spanu, który staje się aktywny w zwróconym kontekście.
 * @returns Nowy, niemodyfikowalny kontekst telemetrii z ustawionym kontekstem spanu.
 */
function withSpanContext(context: TelemetryContext, spanContext: SpanContext): TelemetryContext {
  return { ...context, spanContext };
}

/**
 * Menedżer kontekstu telemetrii oparty na magazynie lokalnym wątku asynchronicznego. Umożliwia
 * odczyt aktywnego kontekstu oraz wykonanie funkcji w ramach wskazanego kontekstu z zachowaniem
 * propagacji przez granice asynchroniczne.
 */
class ContextManager {
  readonly #storage = new AsyncLocalStorage<TelemetryContext>();

  /**
   * Zwraca aktywny kontekst telemetrii.
   *
   * @returns Kontekst zapisany w magazynie lokalnym albo kontekst pusty, gdy magazyn jest nieustawiony.
   */
  active(): TelemetryContext {
    return this.#storage.getStore() ?? ROOT_CONTEXT;
  }

  /**
   * Zwraca kontekst aktywnego spanu.
   *
   * @returns Kontekst aktywnego spanu albo wartość nieokreśloną, gdy żaden span nie jest aktywny.
   */
  activeSpanContext(): SpanContext | undefined {
    return this.active().spanContext;
  }

  /**
   * Wykonuje funkcję w ramach wskazanego kontekstu telemetrii.
   *
   * @param context Kontekst obowiązujący podczas wykonania funkcji.
   * @param fn Funkcja wykonywana w ramach kontekstu.
   * @returns Wartość zwrócona przez wykonaną funkcję.
   */
  with<T>(context: TelemetryContext, fn: () => T): T {
    return this.#storage.run(context, fn);
  }

  /**
   * Wykonuje funkcję w ramach kontekstu z ustawionym kontekstem aktywnego spanu, zbudowanym na
   * podstawie kontekstu bieżącego.
   *
   * @param spanContext Kontekst spanu, który staje się aktywny na czas wykonania funkcji.
   * @param fn Funkcja wykonywana w ramach kontekstu.
   * @returns Wartość zwrócona przez wykonaną funkcję.
   */
  withSpan<T>(spanContext: SpanContext, fn: () => T): T {
    return this.with(withSpanContext(this.active(), spanContext), fn);
  }

  /**
   * Tworzy nowy kontekst będący kopią kontekstu wejściowego z ustawionym kontekstem aktywnego spanu.
   *
   * @param context Kontekst bazowy, którego pozostałe pola są zachowywane.
   * @param spanContext Kontekst spanu, który staje się aktywny w zwróconym kontekście.
   * @returns Nowy, niemodyfikowalny kontekst telemetrii z ustawionym kontekstem spanu.
   */
  withSpanContext(context: TelemetryContext, spanContext: SpanContext): TelemetryContext {
    return withSpanContext(context, spanContext);
  }
}

export { ContextManager, withSpanContext, ROOT_CONTEXT };
export type { TelemetryContext };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
