// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/shared/src/errors.ts
// Responsibility:   Moduł errors.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: shared/errors — typ błędu produktu oraz konwersja dowolnej wartości do obiektu Error.
 *
 * Odpowiedzialność: definiuje klasę błędu Code CLI niosącą ustabilizowany kod w postaci
 * `ERR_…` oraz udostępnia funkcje rozpoznawania tego błędu i normalizacji dowolnej przechwyconej
 * wartości do instancji Error.
 *
 * Zależności: brak zależności zewnętrznych; moduł korzysta wyłącznie z typów wbudowanych.
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

/**
 * Błąd produktu Code CLI opatrzony ustabilizowanym kodem rozpoznawczym.
 *
 * Pole `code` zawiera stały identyfikator błędu w postaci `ERR_…`, przeznaczony do porównań
 * programowych niezależnych od treści komunikatu.
 */
class DanacoError extends Error {
  readonly code: string;
  /**
   * Tworzy błąd produktu.
   *
   * @param code Ustabilizowany kod błędu w postaci `ERR_…`.
   * @param message Komunikat opisowy przeznaczony do dziennika i diagnostyki.
   * @param options Opcje błędu; pole `cause` przenosi pierwotną przyczynę.
   */
  constructor(code: string, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "DanacoError";
    this.code = code;
  }
}

/**
 * Rozpoznaje, czy przekazana wartość jest instancją klasy DanacoError.
 *
 * @param value Wartość poddawana sprawdzeniu.
 * @returns Wartość logiczna prawda, gdy wartość jest instancją DanacoError; w przeciwnym razie fałsz.
 */
function isDanacoError(value: unknown): value is DanacoError {
  return value instanceof DanacoError;
}

/**
 * Normalizuje dowolną przechwyconą wartość do instancji Error.
 *
 * Wartość będąca już instancją Error jest zwracana bez zmian; napis staje się komunikatem
 * nowego błędu; pozostałe wartości są serializowane do postaci tekstowej.
 *
 * @param value Dowolna wartość, najczęściej pochodząca z klauzuli przechwytującej wyjątek.
 * @returns Instancja Error reprezentująca przekazaną wartość.
 */
function toError(value: unknown): Error {
  if (value instanceof Error) return value;
  if (typeof value === "string") return new Error(value);
  try {
    return new Error(JSON.stringify(value) ?? String(value));
  } catch {
    return new Error(String(value));
  }
}

export { DanacoError, isDanacoError, toError };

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
