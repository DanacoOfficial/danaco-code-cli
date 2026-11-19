// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { PythonValueError } from "../guards/python-os.ts";

class PythonRuntimeError extends Error {
  override name = "RuntimeError";
}

class PythonIndexError extends Error {
  override name = "IndexError";
}

class PythonKeyError extends Error {
  override name = "KeyError";
}

class PythonAttributeError extends Error {
  override name = "AttributeError";
}

const VALUE_ERROR_NAMES: ReadonlySet<string> = new Set(["ValueError", "JSONDecodeError", "UnicodeDecodeError", "UnicodeEncodeError"]);

/** Czy wyjątek jest `ValueError` lub jego podklasą. */
function isValueErrorKind(failure: unknown): boolean {
  return failure instanceof PythonValueError || (failure instanceof Error && VALUE_ERROR_NAMES.has(failure.name));
}

/** Czy wyjątek jest `OSError`. */
function isOsErrorKind(failure: unknown): boolean {
  if (typeof failure !== "object" || failure === null) return false;
  const code = (failure as NodeJS.ErrnoException).code;
  return typeof code === "string" && /^E[A-Z0-9]+$/.test(code);
}

export { PythonRuntimeError, PythonIndexError, PythonKeyError, PythonAttributeError, isValueErrorKind, isOsErrorKind };
