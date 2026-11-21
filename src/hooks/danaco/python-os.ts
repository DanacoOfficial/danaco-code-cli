// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: python-os (warstwa hooków Danaco Code).
// Odpowiedzialność: moduł zapewnia zgodność z semantyką Pythona wymaganą przez moduły hooków.
//   Udostępnia opis błędów systemu plików w brzmieniu `str()` oraz `repr()` wyjątków `OSError`,
//   odpowiednik wyjątku `ValueError` oraz sprawdzenie typów liczbowych odczytanych z JSON, w
//   którym wywołanie `isinstance(x, int)` obejmuje również wartości logiczne.
// Zależności: warstwa uruchomienia hooków oraz moduł wartości zgodnych z Pythonem.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { errorRepr, pythonRepr } from "./hook-run.ts";
import { PythonFloat, parsePythonJson } from "./work-mode/python-value.ts";
import type { PyValue } from "./work-mode/python-value.ts";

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

/** Stała dotyczy: podklasa `OSError` Pythona przypisana do kodu błędu (nazwa w `repr()`). */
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

interface SystemError {
  code: string;
  errno?: number;
  path?: string;
  dest?: string;
}

function isOsError(error: unknown): error is SystemError {
  return typeof error === "object" && error !== null && typeof (error as { code?: unknown }).code === "string"
    && /^E[A-Z]+$/.test((error as { code: string }).code);
}

function errnoOf(error: SystemError): [number, string] {
  const known = ERRNO_TABLE[error.code];
  if (known !== undefined) return known;
  return [Math.abs(error.errno ?? 0), error.code];
}

function osErrorText(error: SystemError): string {
  const [number, description] = errnoOf(error);
  let text = "[Errno " + String(number) + "] " + description;
  if (error.path !== undefined) text += ": " + pythonRepr(error.path);
  if (error.path !== undefined && error.dest !== undefined) text += " -> " + pythonRepr(error.dest);
  return text;
}

function pythonErrorRepr(error: unknown): string {
  if (isOsError(error)) {
    const [number, description] = errnoOf(error);
    const name = ERROR_CLASSES[error.code] ?? "OSError";
    return name + "(" + String(number) + ", " + pythonRepr(description) + ")";
  }
  return errorRepr(error);
}

function pythonErrorText(error: unknown): string {
  if (isOsError(error)) return osErrorText(error);
  if (error instanceof Error) return error.message;
  return String(error);
}

class PythonValueError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValueError";
  }
}

/** Klasa dotyczy: błąd porównania wartości różnych typów, jak `TypeError` Pythona przy operatorach porządku. */
class PythonTypeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TypeError";
  }
}

/**
 * Czy wartość spełnia `isinstance(x, int)` Pythona (liczba całkowita z JSON albo wartość
 * logiczna).
 */
function isPyInt(value: unknown): value is number | boolean {
  return (typeof value === "number" && Number.isInteger(value)) || typeof value === "boolean";
}

function isPyIntOrFloat(value: unknown): boolean {
  return typeof value === "number" || typeof value === "boolean" || value instanceof PythonFloat;
}

function isStrictPyInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}

function pyNumeric(value: unknown): number {
  if (value instanceof PythonFloat) return value.value;
  if (typeof value === "boolean") return value ? 1 : 0;
  return typeof value === "number" ? value : Number.NaN;
}

/**
 * Porównuje `left >= right` jak Python: napisy według punktów kodowych, liczby według wartości.
 */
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

function typeName(value: unknown): string {
  if (value === null || value === undefined) return "'NoneType'";
  if (typeof value === "boolean") return "'bool'";
  if (typeof value === "string") return "'str'";
  if (value instanceof PythonFloat || (typeof value === "number" && !Number.isInteger(value))) return "'float'";
  if (typeof value === "number") return "'int'";
  return Array.isArray(value) ? "'list'" : "'dict'";
}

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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
