// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/shared/src/text.ts
// Responsibility:   Moduł text.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: shared/text — operacje na napisach prowadzone w jednostkach punktów kodowych.
 *
 * Odpowiedzialność: udostępnia liczenie długości oraz przycinanie napisów według liczby punktów
 * kodowych Unicode, co zapobiega rozcięciu pary zastępczej, a także prosty dobór formy liczby
 * mnogiej.
 *
 * Zależności: brak zależności zewnętrznych; moduł korzysta wyłącznie z typów wbudowanych.
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

/**
 * Zlicza liczbę punktów kodowych Unicode w napisie.
 *
 * @param text Napis poddawany zliczaniu.
 * @returns Liczba punktów kodowych; para zastępcza liczy się jako jeden punkt kodowy.
 */
function codePointLength(text: string): number {
  let count = 0;
  for (const _ of text) count++;
  return count;
}

/**
 * Przycina napis do początkowych punktów kodowych.
 *
 * @param text Napis wejściowy.
 * @param max Największa dopuszczalna liczba punktów kodowych; wartość niedodatnia daje napis pusty.
 * @returns Początkowy fragment napisu o długości nieprzekraczającej `max` punktów kodowych.
 */
function truncateHead(text: string, max: number): string {
  if (max <= 0) return "";
  let count = 0;
  let end = 0;
  for (const point of text) {
    if (count === max) return text.slice(0, end);
    end += point.length;
    count++;
  }
  return text;
}

/**
 * Przycina napis do końcowych punktów kodowych.
 *
 * @param text Napis wejściowy.
 * @param max Największa dopuszczalna liczba punktów kodowych; wartość niedodatnia daje napis pusty.
 * @returns Końcowy fragment napisu o długości nieprzekraczającej `max` punktów kodowych.
 */
function truncateTail(text: string, max: number): string {
  if (max <= 0) return "";
  const points = Array.from(text);
  return points.length <= max ? text : points.slice(points.length - max).join("");
}

/**
 * Przycina napis w środku, zachowując początek i koniec oraz wstawiając znacznik pominięcia.
 *
 * @param text Napis wejściowy.
 * @param head Liczba zachowywanych punktów kodowych z początku napisu.
 * @param tail Liczba zachowywanych punktów kodowych z końca napisu.
 * @param marker Funkcja zwracająca znacznik wstawiany w miejsce pominięcia; przyjmuje liczbę
 *   pominiętych punktów kodowych.
 * @returns Napis oryginalny, gdy nie przekracza sumy `head` i `tail`; w przeciwnym razie złożenie
 *   początku, znacznika i końca.
 */
function truncateMiddle(text: string, head: number, tail: number, marker: (omitted: number) => string): string {
  const total = codePointLength(text);
  if (total <= head + tail) return text;
  return truncateHead(text, head) + marker(total - head - tail) + truncateTail(text, tail);
}

/**
 * Wybiera formę liczby mnogiej zależnie od liczebności.
 *
 * @param count Liczebność rozstrzygająca o wyborze formy.
 * @param one Forma dla liczebności równej jeden.
 * @param many Forma dla pozostałych liczebności.
 * @returns Forma `one`, gdy `count` wynosi jeden; w przeciwnym razie forma `many`.
 */
function plural(count: number, one: string, many: string): string {
  return count === 1 ? one : many;
}

export { codePointLength, truncateHead, truncateTail, truncateMiddle, plural };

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
