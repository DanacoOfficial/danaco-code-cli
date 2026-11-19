// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wynik operacji bez wyjątków: `ok`, `err` i `unwrap`.

type Result<T, E = Error> = { ok: true; value: T } | { ok: false; error: E };

class ResultError extends Error {
  readonly error: unknown;
  constructor(error: unknown) {
    super("Result was an error (see .error)");
    this.name = "ResultError";
    this.error = error;
  }
}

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
