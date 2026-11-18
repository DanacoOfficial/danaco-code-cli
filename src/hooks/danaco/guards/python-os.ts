// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł zgodności z Pythonem dla guardów hasła. Odpowiada za opis błędów systemu plików tak jak
// `str()` i `repr()` wyjątków `OSError` Pythona, za błąd wartości `ValueError` oraz za sprawdzenie
// typów liczbowych wartości odczytanych z JSON (`isinstance(x, int)` obejmuje wartości logiczne).

import { errorRepr, pythonRepr } from "../hook-run.ts";
import { PythonFloat, parsePythonJson } from "../work-mode/python-value.ts";
import type { PyValue } from "../work-mode/python-value.ts";

// --- Numery i opisy błędów systemu ---
/** Numer błędu Linuksa i opis `strerror` dla kodów zgłaszanych przez moduły systemu plików. */
const ERRNO_TABLE: Readonly<Record<string, [number, string]>> = {
  EPERM: [1, "Operation not permitted"],
  ENOENT: [2, "No such file or directory"],
  ENXIO: [6, "No such device or address"],
  EBADF: [9, "Bad file descriptor"],
  EAGAIN: [11, "Resource temporarily unavailable"],
  EACCES: [13, "Permission denied"],
  EEXIST: [17, "File exists"],
  EXDEV: [18, "Invalid cross-device link"],
  ENOTDIR: [20, "Not a directory"],
  EISDIR: [21, "Is a directory"],
  EINVAL: [22, "Invalid argument"],
  ENOSPC: [28, "No space left on device"],
  EROFS: [30, "Read-only file system"],
  ENOTEMPTY: [39, "Directory not empty"],
  ELOOP: [40, "Too many levels of symbolic links"],
  ENOTSOCK: [88, "Socket operation on non-socket"],
  ETIMEDOUT: [110, "Connection timed out"],
  ECONNREFUSED: [111, "Connection refused"],
};

/** Podklasa `OSError` Pythona przypisana do kodu błędu (nazwa w `repr()`). */
const ERROR_CLASSES: Readonly<Record<string, string>> = {
  ENOENT: "FileNotFoundError",
  EEXIST: "FileExistsError",
  EACCES: "PermissionError",
  EPERM: "PermissionError",
  EISDIR: "IsADirectoryError",
  ENOTDIR: "NotADirectoryError",
  ECONNREFUSED: "ConnectionRefusedError",
  ETIMEDOUT: "TimeoutError",
  EAGAIN: "BlockingIOError",
};

// --- Rozpoznanie i opis błędu systemu ---
/** Błąd systemu plików z kodem (`code`), ścieżką (`path`) i ścieżką docelową (`dest`). */
interface SystemError {
  code: string;
  errno?: number;
  path?: string;
  dest?: string;
}

/** Czy wyjątek pochodzi z wywołania systemowego (odpowiednik `OSError` Pythona). */
function isOsError(error: unknown): error is SystemError {
  return typeof error === "object" && error !== null && typeof (error as { code?: unknown }).code === "string"
    && /^E[A-Z]+$/.test((error as { code: string }).code);
}

/** Zwraca numer i opis błędu systemu; nieznany kod daje numer z wyjątku i sam kod jako opis. */
function errnoOf(error: SystemError): [number, string] {
  const known = ERRNO_TABLE[error.code];
  if (known !== undefined) return known;
  return [Math.abs(error.errno ?? 0), error.code];
}

/** Zwraca tekst błędu systemu jak `str(OSError)`: numer, opis i ścieżki w postaci `repr()`. */
function osErrorText(error: SystemError): string {
  const [number, description] = errnoOf(error);
  let text = "[Errno " + String(number) + "] " + description;
  if (error.path !== undefined) text += ": " + pythonRepr(error.path);
  if (error.path !== undefined && error.dest !== undefined) text += " -> " + pythonRepr(error.dest);
  return text;
}

/** Zwraca opis wyjątku jak `repr()` Pythona; błąd systemu dostaje nazwę podklasy `OSError`. */
function pythonErrorRepr(error: unknown): string {
  if (isOsError(error)) {
    const [number, description] = errnoOf(error);
    const name = ERROR_CLASSES[error.code] ?? "OSError";
    return name + "(" + String(number) + ", " + pythonRepr(description) + ")";
  }
  return errorRepr(error);
}

/** Zwraca opis wyjątku jak `str()` Pythona (błąd systemu z numerem, pozostałe sama treść). */
function pythonErrorText(error: unknown): string {
  if (isOsError(error)) return osErrorText(error);
  if (error instanceof Error) return error.message;
  return String(error);
}

// --- Błąd wartości ---
/** Odpowiednik `ValueError` Pythona: niepoprawna wartość argumentu. */
class PythonValueError extends Error {
  /** Tworzy błąd z treścią; nazwa w `repr()` to `ValueError`. */
  constructor(message: string) {
    super(message);
    this.name = "ValueError";
  }
}

/** Błąd porównania wartości różnych typów, jak `TypeError` Pythona przy operatorach porządku. */
class PythonTypeError extends Error {
  /** Tworzy błąd z treścią; nazwa w `repr()` to `TypeError`. */
  constructor(message: string) {
    super(message);
    this.name = "TypeError";
  }
}

// --- Typy liczbowe wartości z JSON ---
/**
 * Czy wartość spełnia `isinstance(x, int)` Pythona (liczba całkowita z JSON albo wartość logiczna).
 */
function isPyInt(value: unknown): value is number | boolean {
  return (typeof value === "number" && Number.isInteger(value)) || typeof value === "boolean";
}

/** Czy wartość spełnia `isinstance(x, (int, float))` Pythona. */
function isPyIntOrFloat(value: unknown): boolean {
  return typeof value === "number" || typeof value === "boolean" || value instanceof PythonFloat;
}

/** Czy wartość jest liczbą całkowitą, ale nie wartością logiczną (`int` bez `bool`). */
function isStrictPyInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}

/** Zwraca wartość liczbową wartości z JSON (wartość logiczna to 1 albo 0). */
function pyNumeric(value: unknown): number {
  if (value instanceof PythonFloat) return value.value;
  if (typeof value === "boolean") return value ? 1 : 0;
  return typeof value === "number" ? value : Number.NaN;
}

/** Porównuje `left >= right` jak Python: napisy według punktów kodowych, liczby według wartości. */
function pyGreaterOrEqual(left: unknown, right: unknown): boolean {
  if (typeof left === "string" && typeof right === "string") {
    const a = Array.from(left);
    const b = Array.from(right);
    for (let index = 0; index < Math.min(a.length, b.length); index++) {
      const difference = (a[index]?.codePointAt(0) ?? 0) - (b[index]?.codePointAt(0) ?? 0);
      if (difference !== 0) return difference > 0;
    }
    return a.length >= b.length;
  }
  if (isPyIntOrFloat(left) && isPyIntOrFloat(right)) return pyNumeric(left) >= pyNumeric(right);
  throw new PythonTypeError("'>=' not supported between instances of " + typeName(left) + " and " + typeName(right));
}

/** Zwraca nazwę typu Pythona wartości z JSON w cudzysłowie, jak w komunikacie `TypeError`. */
function typeName(value: unknown): string {
  if (value === null || value === undefined) return "'NoneType'";
  if (typeof value === "boolean") return "'bool'";
  if (typeof value === "string") return "'str'";
  if (value instanceof PythonFloat || (typeof value === "number" && !Number.isInteger(value))) return "'float'";
  if (typeof value === "number") return "'int'";
  return Array.isArray(value) ? "'list'" : "'dict'";
}

// --- Odczyt JSON ---
/**
 * Odczytuje JSON jak `json.loads` Pythona; błąd składni ma treść z wierszem, kolumną i pozycją
 * znaku, jak `JSONDecodeError` Pythona.
 */
function loadsJson(text: string): PyValue {
  try {
    return parsePythonJson(text);
  } catch (error) {
    const match = error instanceof Error && error.name === "JSONDecodeError" ? /^([\s\S]*): char (\d+)$/.exec(error.message) : null;
    if (error instanceof Error && match) {
      const position = Number(match[2]);
      const before = text.slice(0, position);
      const line = before.split("\n").length;
      const column = position - before.lastIndexOf("\n");
      error.message = (match[1] ?? "") + ": line " + String(line) + " column " + String(column) + " (char " + String(position) + ")";
    }
    throw error;
  }
}

export {
  PythonTypeError,
  PythonValueError,
  isOsError,
  isPyInt,
  isPyIntOrFloat,
  isStrictPyInt,
  loadsJson,
  osErrorText,
  pyGreaterOrEqual,
  pyNumeric,
  pythonErrorRepr,
  pythonErrorText,
  typeName,
};
export type { SystemError };
