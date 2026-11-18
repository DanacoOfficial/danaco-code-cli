// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł błędów. Odpowiada za wspólną klasę bazową błędów silnika z kodem maszynowym
// oraz za sprowadzanie dowolnej rzuconej wartości do obiektu Error.

// --- Bazowy błąd silnika: kod ERR_…, opis i opcjonalna przyczyna ---
class DanacoError extends Error {
  readonly code: string;
  constructor(code: string, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "DanacoError";
    this.code = code;
  }
}

// --- Rozpoznanie błędu silnika i normalizacja nieznanych wartości ---
function isDanacoError(value: unknown): value is DanacoError {
  return value instanceof DanacoError;
}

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
