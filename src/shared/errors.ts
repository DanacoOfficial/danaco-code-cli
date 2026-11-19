// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Błędy Code CLI z kodem `ERR_…` i konwersja wartości do Error.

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
