// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/shared/src/ids.ts
// Responsibility:   Moduł ids.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: shared/ids — generowanie identyfikatorów oraz walidacja nazw.
 *
 * Odpowiedzialność: udostępnia tworzenie identyfikatorów złożonych z prefiksu oraz szesnastu
 * znaków szesnastkowych, rozpoznawanie poprawności takiego identyfikatora oraz walidację nazw
 * nadawanych przez operatora.
 *
 * Zależności: globalny obiekt kryptograficzny środowiska uruchomieniowego (`crypto`) jako
 * domyślne źródło losowości.
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

const HEX_LENGTH = 16;
const SLUG = /^[a-zA-Z0-9._-]{1,64}$/;

/**
 * Źródło losowych bajtów.
 *
 * Funkcja przyjmuje żądaną liczbę bajtów i zwraca tablicę bajtów o tej długości, umożliwiając
 * wstrzyknięcie deterministycznego źródła w testach.
 */
type RandomBytes = (length: number) => Uint8Array;

const systemRandom: RandomBytes = (length) => crypto.getRandomValues(new Uint8Array(length));

/**
 * Tworzy identyfikator złożony z prefiksu oraz szesnastu znaków szesnastkowych.
 *
 * @param prefix Prefiks poprzedzający część losową identyfikatora.
 * @param random Źródło losowych bajtów; domyślnie generator kryptograficzny środowiska.
 * @returns Identyfikator będący połączeniem prefiksu oraz szesnastu znaków szesnastkowych.
 */
function newId(prefix: string, random: RandomBytes = systemRandom): string {
  const bytes = random(HEX_LENGTH / 2);
  let hex = "";
  for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
  return prefix + hex;
}

/**
 * Rozpoznaje, czy napis jest identyfikatorem o zadanym prefiksie.
 *
 * @param value Napis poddawany sprawdzeniu.
 * @param prefix Wymagany prefiks identyfikatora.
 * @returns Wartość prawda, gdy napis rozpoczyna się prefiksem, a po nim następuje dokładnie
 *   szesnaście znaków szesnastkowych; w przeciwnym razie fałsz.
 */
function isId(value: string, prefix: string): boolean {
  if (!value.startsWith(prefix)) return false;
  const tail = value.slice(prefix.length);
  return tail.length === HEX_LENGTH && /^[0-9a-f]+$/.test(tail);
}

/**
 * Rozpoznaje, czy napis jest poprawną nazwą nadawaną przez operatora.
 *
 * Nazwa jest poprawna, gdy ma od jednego do sześćdziesięciu czterech znaków ze zbioru liter
 * i cyfr ASCII oraz znaków kropki, podkreślenia i myślnika.
 *
 * @param value Napis poddawany sprawdzeniu.
 * @returns Wartość prawda, gdy napis spełnia regułę poprawnej nazwy; w przeciwnym razie fałsz.
 */
function isSlug(value: string): boolean {
  return SLUG.test(value);
}

export { newId, isId, isSlug };
export type { RandomBytes };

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
