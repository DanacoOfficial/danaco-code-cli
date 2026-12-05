// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/shared/src/keyed-queue.ts
// Responsibility:   Moduł keyed-queue.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: shared/keyed-queue — kolejka zadań szeregowanych według klucza.
 *
 * Odpowiedzialność: udostępnia kolejkę, w której zadania o tym samym kluczu wykonywane są
 * sekwencyjnie w kolejności zgłoszenia, natomiast zadania o różnych kluczach mogą przebiegać
 * równolegle.
 *
 * Zależności: brak zależności zewnętrznych; moduł korzysta wyłącznie z typów wbudowanych.
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

/**
 * Kolejka zadań szeregowanych według klucza.
 *
 * Metoda `run` zgłasza zadanie związane z kluczem, a metoda `pendingKeys` podaje liczbę
 * kluczy posiadających zadania w toku lub oczekujące.
 */
interface KeyedQueue {
  run<T>(key: string, task: () => Promise<T>): Promise<T>;
  pendingKeys(): number;
}

/**
 * Tworzy kolejkę zadań szeregowanych według klucza.
 *
 * Dla każdego klucza utrzymywany jest łańcuch obietnic zapewniający, że kolejne zadanie
 * o tym samym kluczu rozpoczyna się dopiero po zakończeniu poprzedniego, niezależnie od tego,
 * czy poprzednie zakończyło się powodzeniem, czy błędem. Wpis klucza jest usuwany po oczyszczeniu
 * jego łańcucha.
 *
 * @returns Nowa, pusta instancja kolejki.
 * Efekty uboczne: metoda `run` uruchamia przekazane zadanie i utrzymuje wewnętrzny rejestr
 * łańcuchów zadań dla poszczególnych kluczy.
 */
function createKeyedQueue(): KeyedQueue {
  const tails = new Map<string, Promise<unknown>>();
  return {
    run<T>(key: string, task: () => Promise<T>): Promise<T> {
      const previous = tails.get(key) ?? Promise.resolve();
      const result = previous.then(task, task);
      const tail = result.then(
        () => undefined,
        () => undefined,
      );
      tails.set(key, tail);
      void tail.then(() => {
        if (tails.get(key) === tail) tails.delete(key);
      });
      return result;
    },
    pendingKeys(): number {
      return tails.size;
    },
  };
}

export { createKeyedQueue };
export type { KeyedQueue };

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
