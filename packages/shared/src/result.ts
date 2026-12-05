// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/shared/src/result.ts
// Responsibility:   Moduł result.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: shared/result — reprezentacja wyniku operacji bez użycia wyjątków.
 *
 * Odpowiedzialność: definiuje typ sumacyjny rozdzielający powodzenie od niepowodzenia oraz
 * funkcje konstruujące i odczytujące ten wynik, co pozwala przekazywać błędy jako wartości.
 *
 * Zależności: brak zależności zewnętrznych; moduł korzysta wyłącznie z typów wbudowanych.
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

/**
 * Wynik operacji rozdzielający powodzenie od niepowodzenia.
 *
 * Wariant powodzenia niesie wartość typu `T` w polu `value`, a wariant niepowodzenia niesie
 * błąd typu `E` w polu `error`. Pole `ok` rozstrzyga o wariancie.
 */
type Result<T, E = Error> = { ok: true; value: T } | { ok: false; error: E };

/**
 * Błąd zgłaszany przy próbie odczytania wartości z wyniku niepowodzenia.
 *
 * Pole `error` przenosi pierwotny błąd przechowywany w wyniku.
 */
class ResultError extends Error {
  readonly error: unknown;
  /**
   * Tworzy błąd odczytu wyniku.
   *
   * @param error Pierwotny błąd przechowywany w wyniku niepowodzenia.
   */
  constructor(error: unknown) {
    super("Result was an error (see .error)");
    this.name = "ResultError";
    this.error = error;
  }
}

/**
 * Konstruuje wynik powodzenia niosący wartość.
 *
 * @param value Wartość wyniku powodzenia.
 * @returns Wynik w wariancie powodzenia.
 */
function ok<T>(value: T): Result<T, never> {
  return { ok: true, value };
}

/**
 * Konstruuje wynik niepowodzenia niosący błąd.
 *
 * @param error Błąd wyniku niepowodzenia.
 * @returns Wynik w wariancie niepowodzenia.
 */
function err<E>(error: E): Result<never, E> {
  return { ok: false, error };
}

/**
 * Odczytuje wartość z wyniku powodzenia albo zgłasza błąd dla wyniku niepowodzenia.
 *
 * @param result Wynik poddawany odczytowi.
 * @returns Wartość przechowywana w wyniku powodzenia.
 * @throws ResultError, gdy przekazany wynik jest wynikiem niepowodzenia.
 */
function unwrap<T, E>(result: Result<T, E>): T {
  if (result.ok) return result.value;
  throw new ResultError(result.error);
}

export { ResultError, ok, err, unwrap };
export type { Result };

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
