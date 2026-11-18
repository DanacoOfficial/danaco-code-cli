// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wspólna klasa bazowa błędów silnika z kodem maszynowym oraz sprowadzanie dowolnej rzuconej
// wartości do obiektu Error.

/**
 * Błąd silnika. `code` to stały kod maszynowy w postaci `ERR_…`, po którym rozpoznają błąd inne
 * sektory i widok operatora; `cause` przechowuje błąd źródłowy.
 */
class DanacoError extends Error {
  readonly code: string;
  constructor(code: string, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "DanacoError";
    this.code = code;
  }
}

function isDanacoError(value: unknown): value is DanacoError {
  return value instanceof DanacoError;
}

/**
 * Zamienia dowolną rzuconą wartość na `Error`: błąd zwraca bez zmian, tekst staje się
 * komunikatem, obiekt jest zapisywany jako JSON, a gdy to niemożliwe — jako tekst.
 */
function toError(value: unknown): Error {
  if (value instanceof Error) return value;
  if (typeof value === "string") return new Error(value);
  try {
    return new Error(JSON.stringify(value));
  } catch {
    return new Error(String(value));
  }
}

export { DanacoError, isDanacoError, toError };
