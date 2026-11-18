// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł argumentów narzędzi vm. Odpowiada za odczyt pól wejścia (tekst, liczba całkowita,
// wartość logiczna, ścieżka) z komunikatami błędów pierwowzoru i kontrolą ścieżek serwera.

import type { EnvSource } from "../../config/index.ts";
import { ToolError } from "../tool.ts";
import { checkServerPath } from "./guard.ts";

// --- Wejście narzędzia ---
/** Wejście narzędzia po walidacji schematu: dowolne pola. */
type Input = Record<string, unknown>;

/** Buduje błąd `invalid_argument` z komunikatem. */
function invalid(message: string, hint = ""): ToolError {
  return new ToolError("invalid_argument", message, hint);
}

// --- Pola tekstowe, liczbowe i logiczne ---
/**
 * Czyta pole tekstowe: brak albo pusty napis daje `""` (błąd, gdy wymagane); wartość innego typu
 * albo dłuższa niż `high` znaków jest błędem.
 */
function textArg(input: Input, name: string, high: number, required = false): string {
  const value = input[name];
  if (value === undefined || value === null || value === "") {
    if (required) throw invalid("field " + name + " is required");
    return "";
  }
  if (typeof value !== "string") throw invalid("field " + name + " must be a string");
  if (value.length > high) throw invalid("field " + name + " may have at most " + high + " characters; got " + value.length);
  return value;
}

/**
 * Czyta pole całkowite z zakresu `low`–`high`; przyjmuje też napis z cyframi. Brak pola daje
 * `fallback` (null oznacza brak wartości); wartość logiczna, ułamek albo liczba spoza zakresu jest
 * błędem.
 */
function intArg(input: Input, name: string, fallback: number | null, low: number, high: number): number | null {
  let value = name in input ? input[name] : fallback;
  if (value === null || value === undefined) return null;
  if (typeof value === "string" && /^-?\d+$/.test(value.trim())) value = Number.parseInt(value.trim(), 10);
  if (typeof value === "boolean" || typeof value !== "number" || !Number.isInteger(value) || value < low || value > high) {
    throw invalid("field " + name + " must be an integer from " + low + " to " + high);
  }
  return value;
}

/** Czyta pole logiczne; brak pola daje `fallback`, wartość innego typu jest błędem. */
function boolArg(input: Input, name: string, fallback = false): boolean {
  const value = name in input ? input[name] : fallback;
  if (typeof value !== "boolean") throw invalid("field " + name + " must be true or false");
  return value;
}

// --- Ścieżki ---
/**
 * Ścieżka przekazywana klientowi: niepusty napis, który nie zaczyna się od `-` (nie jest flagą).
 */
function pathArg(value: unknown, name: string): string {
  if (typeof value !== "string" || value.trim() === "") throw invalid("field " + name + " must contain non-empty strings");
  if (value.startsWith("-")) throw invalid("field " + name + ": a path must not start with „-”");
  return value;
}

/**
 * Ścieżka po stronie serwera: jak `pathArg`, a potem kontrola ścieżek chronionych dla operacji
 * `read` (źródło wysyłki) albo `write` (cel zapisu).
 */
function serverPath(value: unknown, name: string, operation: "read" | "write", env: EnvSource, cwd: string): string {
  const path = pathArg(value, name);
  return checkServerPath(path, name, env, cwd);
}

export { invalid, textArg, intArg, boolArg, pathArg, serverPath };
export type { Input };
