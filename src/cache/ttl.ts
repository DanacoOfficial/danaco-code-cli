// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: ttl (sektor cache Danaco Code).
// Odpowiedzialność: moduł wybiera czas życia znacznika bufora przez porównanie wartości
//   netto wariantu o krótkim i o długim czasie życia, obliczonej z oczekiwanej liczby odczytów
//   oraz kosztu zapisu znacznika.
// Zależności: typ `CostModel` z modułu modelu kosztu oraz typ `Ttl` z modułu konfiguracji
//   sektora.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { CostModel } from "./cost-model.ts";
import type { Ttl } from "./keys.ts";

/**
 * Parametry wyboru czasu życia znacznika. Pola `ttlShort` oraz `ttlLong` określają rozpatrywane
 * warianty czasu życia, a `readsInShort` oraz `readsInLong` oczekiwaną liczbę odczytów w okresie
 * obowiązywania odpowiednio krótkiego i długiego czasu życia.
 */
interface TtlOptions {
  ttlShort: Ttl;
  ttlLong: Ttl;
  readsInShort: number;
  readsInLong: number;
}

/**
 * Wynik wyboru czasu życia. Pole `ttl` zawiera wybrany czas życia, a pola `shortValue` oraz
 * `longValue` wartość netto obliczoną odpowiednio dla wariantu krótkiego i długiego.
 */
interface TtlChoice {
  ttl: Ttl;
  shortValue: number;
  longValue: number;
}

/**
 * Wybiera czas życia znacznika maksymalizujący wartość netto buforowania.
 *
 * Dla każdego wariantu wartość netto jest różnicą między oszczędnością wynikającą z oczekiwanych
 * odczytów a kosztem zapisu znacznika. Przy równych wartościach wybierany jest wariant krótki.
 *
 * @param tokens Liczba tokenów bloku poddawanego buforowaniu.
 * @param cost Model kosztu wyznaczający koszt zapisu oraz oszczędność odczytu.
 * @param options Parametry obejmujące rozpatrywane czasy życia oraz oczekiwane liczby odczytów.
 * @returns Wybrany czas życia wraz z wartościami netto obu wariantów.
 */
function chooseTtl(tokens: number, cost: CostModel, options: TtlOptions): TtlChoice {
  const saving = cost.savingPerRead(tokens);
  const shortValue = options.readsInShort * saving - cost.writeCost(tokens, options.ttlShort);
  const longValue = options.readsInLong * saving - cost.writeCost(tokens, options.ttlLong);
  return { ttl: longValue > shortValue ? options.ttlLong : options.ttlShort, shortValue, longValue };
}

export { chooseTtl };
export type { TtlChoice, TtlOptions };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
