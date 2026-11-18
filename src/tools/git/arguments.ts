// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł argumentów narzędzi git. Odpowiada za odczyt pól wejścia z taką samą tolerancją jak
// rdzeń pierwowzoru: liczby całkowite w zakresie, wartości logiczne, wybór z listy, teksty
// o ograniczonej długości oraz listy ścieżek.

import { ToolError } from "../tool.ts";

/** Wejście narzędzia po walidacji schematu: dowolne pola o nieznanych wartościach. */
type Input = Record<string, unknown>;

// --- Pola tekstowe ---
/**
 * Czyta pole tekstowe po obcięciu białych znaków. Brak albo pusty napis daje pusty wynik, chyba
 * że pole jest wymagane; długość poza `low`–`high` i wartość nienapisowa to `invalid_argument`.
 */
function textArgument(input: Input, name: string, required = false, low = 1, high = 100000): string {
  const value = input[name];
  if (value === undefined || value === null || (typeof value === "string" && value.trim().length === 0 && !required)) {
    if (required) throw new ToolError("invalid_argument", "field " + name + " is required");
    return "";
  }
  if (typeof value !== "string") throw new ToolError("invalid_argument", "field " + name + " must be a string");
  const length = value.trim().length;
  if (length < low || length > high) throw new ToolError("invalid_argument", "field " + name + " must have between " + low + " and " + high + " characters; received " + length);
  return value.trim();
}

// --- Pola liczbowe i logiczne ---
/** Czyta liczbę całkowitą (napis z cyframi przyjmowany) i sprawdza zakres `low`–`high`. */
function integerArgument(input: Input, name: string, fallback: number, low: number, high: number): number {
  let value = input[name] ?? fallback;
  if (typeof value === "string" && /^-?\d+$/.test(value.trim())) value = Number(value.trim());
  if (typeof value !== "number" || !Number.isInteger(value)) throw new ToolError("invalid_argument", "field " + name + " must be an integer between " + low + " and " + high);
  if (value < low || value > high) throw new ToolError("invalid_argument", "field " + name + " must be between " + low + " and " + high + "; received " + value);
  return value;
}

/** Czyta wartość logiczną (także napisy `true`/`false`); inna wartość to `invalid_argument`. */
function booleanArgument(input: Input, name: string, fallback: boolean): boolean {
  const value = input[name] ?? fallback;
  if (typeof value === "string" && ["true", "false"].includes(value.trim().toLowerCase())) return value.trim().toLowerCase() === "true";
  if (typeof value !== "boolean") throw new ToolError("invalid_argument", "field " + name + " must be true or false");
  return value;
}

/** Czyta wartość z listy dozwolonych; brak i pusty napis dają wartość domyślną. */
function choiceArgument(input: Input, name: string, allowed: readonly string[], fallback: string): string {
  const value = input[name];
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value !== "string" || !allowed.includes(value)) throw new ToolError("invalid_argument", "field " + name + " accepts only: " + allowed.join(", ") + "; received " + JSON.stringify(value));
  return value;
}

// --- Listy ścieżek ---
/**
 * Czyta listę napisów; brak daje `undefined`, a wartość niebędąca listą napisów to
 * `invalid_argument`.
 */
function stringListArgument(input: Input, name: string, nonEmpty = false): string[] | undefined {
  const value = input[name];
  if (value === undefined || value === null) return undefined;
  const valid = Array.isArray(value) && value.every((item) => typeof item === "string" && (!nonEmpty || item.trim().length > 0));
  if (!valid) throw new ToolError("invalid_argument", "field " + name + " must be a list of " + (nonEmpty ? "non-empty " : "") + "strings");
  return value as string[];
}

export { textArgument, integerArgument, booleanArgument, choiceArgument, stringListArgument };
export type { Input };
