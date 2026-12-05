// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/shared/src/clock.ts
// Responsibility:   Moduł clock.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: shared/clock — abstrakcja źródła czasu.
 *
 * Odpowiedzialność: definiuje jednolite źródło czasu stosowane w Code CLI oraz dostarcza jego
 * domyślną realizację opartą na zegarze systemowym. Jednolity dostęp do czasu umożliwia podstawienie
 * zegara wirtualnego, co ułatwia testy zależne od czasu.
 *
 * Zależności: globalne funkcje środowiska uruchomieniowego `Date`, `performance` oraz `setTimeout`.
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

/**
 * Źródło czasu stosowane w Code CLI.
 *
 * Metoda `now` zwraca bieżący czas ścienny w milisekundach od epoki; metoda `monotonicNow`
 * zwraca wartość zegara monotonicznego przeznaczoną do pomiaru odstępów; metoda `setTimeout`
 * planuje wywołanie zwrotne po zadanym czasie i zwraca funkcję anulującą to zaplanowanie.
 */
interface Clock {
  now(): number;
  monotonicNow(): number;
  setTimeout(callback: () => void, ms: number, options?: { unref?: boolean }): () => void;
}

/**
 * Domyślna realizacja źródła czasu oparta na zegarze systemowym środowiska uruchomieniowego.
 */
const systemClock: Clock = {
  now: () => Date.now(),
  monotonicNow: () => performance.now(),
  setTimeout(callback, ms, options) {
    const timer = setTimeout(callback, ms);
    if (options?.unref) timer.unref();
    return () => clearTimeout(timer);
  },
};

/**
 * Zwraca obietnicę spełnianą po upływie zadanego czasu, z możliwością anulowania.
 *
 * @param ms Czas oczekiwania w milisekundach.
 * @param clock Źródło czasu używane do zaplanowania zakończenia; domyślnie zegar systemowy.
 * @param signal Opcjonalny sygnał przerwania; jego aktywacja anuluje oczekiwanie.
 * @returns Obietnica spełniana po upływie zadanego czasu.
 * @throws Error z komunikatem `aborted`, gdy sygnał przerwania jest aktywny w chwili wywołania
 *   albo zostanie aktywowany przed upływem czasu.
 * Efekty uboczne: planuje i w razie anulowania usuwa wpis licznika czasu.
 */
function sleep(ms: number, clock: Clock = systemClock, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("aborted"));
      return;
    }
    const cancel = clock.setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    function onAbort(): void {
      cancel();
      reject(new Error("aborted"));
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export { systemClock, sleep };
export type { Clock };

/*
 * (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
 * Oprogramowanie własnościowe; użycie, zwielokrotnianie i rozpowszechnianie wyłącznie na
 * warunkach umowy licencyjnej zawartej z Danaco.
 * Kontakt wsparcia: support@danaco-group.pl.
 * Koniec pliku.
 */

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
