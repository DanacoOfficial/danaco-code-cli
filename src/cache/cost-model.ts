// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: cost-model (sektor cache Danaco Code).
// Odpowiedzialność: moduł wyznacza model kosztu buforowania, obejmujący koszt zapisu znacznika
//   dla wybranego czasu życia oraz oszczędność wynikającą z pojedynczego trafienia w buforze,
//   na podstawie mnożników rozliczeniowych odczytu i zapisu.
// Zależności: typy `CacheKeys` oraz `Ttl` z modułu konfiguracji sektora.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { CacheKeys, Ttl } from "./keys.ts";

/**
 * Mnożniki rozliczeniowe modelu kosztu. Pole `read` określa udział kosztu odczytu z bufora wobec
 * kosztu pełnego, `write5m` mnożnik kosztu zapisu znacznika o krótkim czasie życia, a `write1h`
 * mnożnik kosztu zapisu znacznika o długim czasie życia.
 */
interface CostMultipliers {
  read: number;
  write5m: number;
  write1h: number;
}

/**
 * Interfejs modelu kosztu. Metoda `writeCost` zwraca koszt zapisu znacznika dla zadanej liczby
 * tokenów i czasu życia, a metoda `savingPerRead` oszczędność osiąganą przy pojedynczym trafieniu
 * w buforze.
 */
interface CostModel {
  writeCost(tokens: number, ttl: Ttl): number;
  savingPerRead(tokens: number): number;
}

/**
 * Tworzy model kosztu na podstawie jawnie podanych mnożników rozliczeniowych.
 *
 * @param multipliers Mnożniki kosztu odczytu oraz zapisu dla obu czasów życia.
 * @returns Model kosztu wyznaczający koszt zapisu oraz oszczędność odczytu.
 */
function createCostModel(multipliers: CostMultipliers): CostModel {
  return {
    writeCost(tokens, ttl) {
      return tokens * (ttl === "1h" ? multipliers.write1h : multipliers.write5m);
    },
    savingPerRead(tokens) {
      return tokens * (1 - multipliers.read);
    },
  };
}

/**
 * Tworzy model kosztu na podstawie rozwiązanej konfiguracji sektora.
 *
 * @param keys Konfiguracja sektora zawierająca mnożniki odczytu i zapisu.
 * @returns Model kosztu zgodny z mnożnikami wynikającymi z konfiguracji.
 */
function costModelFor(keys: CacheKeys): CostModel {
  return createCostModel({ read: keys.readMultiplier, write5m: keys.write5mMultiplier, write1h: keys.write1hMultiplier });
}

export { costModelFor, createCostModel };
export type { CostModel, CostMultipliers };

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
