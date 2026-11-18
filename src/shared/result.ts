// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wyniku operacji. Odpowiada za jednolity sposób zwracania powodzenia albo błędu
// bez rzucania wyjątków; używają go wszystkie sektory silnika.

// --- Typ wyniku: powodzenie z wartością albo niepowodzenie z błędem ---
type Result<T, E = Error> = { ok: true; value: T } | { ok: false; error: E };

// --- Błąd rzucany przy odpakowaniu wyniku, który był niepowodzeniem ---
class ResultError extends Error {
  readonly error: unknown;
  constructor(error: unknown) {
    super("Result was an error (see .error)");
    this.name = "ResultError";
    this.error = error;
  }
}

// --- Konstruktory wyniku i odpakowanie wartości ---
function ok<T>(value: T): Result<T, never> {
  return { ok: true, value };
}

function err<E>(error: E): Result<never, E> {
  return { ok: false, error };
}

function unwrap<T, E>(result: Result<T, E>): T {
  if (result.ok) return result.value;
  throw new ResultError(result.error);
}

export { ResultError, ok, err, unwrap };
export type { Result };
