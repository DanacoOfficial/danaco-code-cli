// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/shared/src/events.ts
// Responsibility:   Moduł events.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: shared/events — wewnątrzprocesowy sygnał zdarzeń.
 *
 * Odpowiedzialność: udostępnia prosty mechanizm powiadamiania słuchaczy o zdarzeniach wewnątrz
 * procesu, w którym błąd jednego słuchacza nie przerywa powiadamiania pozostałych, a zebrane
 * błędy są zgłaszane po zakończeniu emisji.
 *
 * Zależności: brak zależności zewnętrznych; moduł korzysta wyłącznie z typów wbudowanych.
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

/**
 * Sygnał o stałej liście argumentów. `subscribe` dodaje słuchacza i zwraca funkcję odpięcia,
 * `emit` powiadamia wszystkich, `clear` usuwa słuchaczy.
 */
interface Signal<T extends unknown[]> {
  subscribe(listener: (...args: T) => void): () => void;
  emit(...args: T): void;
  clear(): void;
}

/**
 * Tworzy sygnał. Każdy słuchacz jest wywoływany nawet wtedy, gdy wcześniejszy rzucił błąd;
 * pojedynczy błąd jest rzucany dalej po emisji, kilka błędów łączy `AggregateError`.
 */
function createSignal<T extends unknown[]>(): Signal<T> {
  const listeners = new Set<(...args: T) => void>();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    emit(...args) {
      const failures: unknown[] = [];
      for (const listener of listeners) {
        try {
          listener(...args);
        } catch (failure) {
          failures.push(failure);
        }
      }
      if (failures.length === 1) throw failures[0];
      if (failures.length > 1) throw new AggregateError(failures, "Signal listener(s) threw");
    },
    clear() {
      listeners.clear();
    },
  };
}

export { createSignal };
export type { Signal };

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
