// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wyniku operacji. Odpowiada za jednolity sposób zwracania powodzenia albo błędu
// bez rzucania wyjątków; używają go wszystkie sektory silnika.

// --- Typ wyniku: powodzenie z wartością albo niepowodzenie z błędem ---
/**
 * Wynik operacji: `ok: true` niesie wartość, `ok: false` niesie błąd. Wywołujący sprawdza pole
 * `ok` zamiast łapać wyjątek.
 */
type Result<T, E = Error> = { ok: true; value: T } | { ok: false; error: E };

// --- Błąd rzucany przy odpakowaniu wyniku, który był niepowodzeniem ---
/**
 * Wyjątek rzucany przez `unwrap`, gdy wynik był niepowodzeniem; pierwotny błąd jest w polu
 * `error`.
 */
class ResultError extends Error {
  readonly error: unknown;
  constructor(error: unknown) {
    super("Result was an error (see .error)");
    this.name = "ResultError";
    this.error = error;
  }
}

// --- Konstruktory wyniku i odpakowanie wartości ---
/** Buduje wynik powodzenia z podaną wartością. */
function ok<T>(value: T): Result<T, never> {
  return { ok: true, value };
}

/** Buduje wynik niepowodzenia z podanym błędem. */
function err<E>(error: E): Result<never, E> {
  return { ok: false, error };
}

/**
 * Zwraca wartość z wyniku powodzenia; dla niepowodzenia rzuca `ResultError`. Do miejsc, w których
 * błąd oznacza usterkę programu.
 */
function unwrap<T, E>(result: Result<T, E>): T {
  if (result.ok) return result.value;
  throw new ResultError(result.error);
}

export { ResultError, ok, err, unwrap };
export type { Result };
