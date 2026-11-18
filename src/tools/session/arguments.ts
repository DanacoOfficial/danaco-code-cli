// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł pomocników argumentów podsystemu session. Odpowiada za odczyt liczby całkowitej, wyboru
// z listy i tekstu z wejścia narzędzia z komunikatami błędów jak w rdzeniu pierwowzoru.

import { ToolError } from "../tool.ts";

// --- Błąd argumentu ---
/** Błąd `invalid_argument` z komunikatem będącym pełnym zdaniem. */
function argumentError(message: string, hint = ""): ToolError {
  return new ToolError("invalid_argument", message, hint);
}

// --- Odczyt wartości ---
/**
 * Liczba całkowita z pola; napis przyjmowany tylko w postaci cyfr (z minusem), bool odrzucany.
 * Brak pola daje wartość domyślną; wartość poza zakresem to błąd.
 */
function integerArgument(input: Record<string, unknown>, name: string, fallback: number, low: number, high: number): number {
  let value: unknown = input[name] === undefined ? fallback : input[name];
  if (typeof value === "string" && /^-?\d+$/.test(value.trim())) value = Number.parseInt(value.trim(), 10);
  if (typeof value !== "number" || !Number.isInteger(value)) throw argumentError("Field " + name + " must be an integer from " + low + " to " + high + ".");
  if (value < low || value > high) throw argumentError("Field " + name + " must be within the range " + low + " to " + high + "; received " + value + ".");
  return value;
}

/**
 * Wartość z listy dozwolonych; `blankDefault` traktuje brak i pusty napis jako wartość domyślną,
 * inaczej brak jest błędem z listą dozwolonych wartości.
 */
function choiceArgument(input: Record<string, unknown>, name: string, allowed: readonly string[], fallback = "", blankDefault = true): string {
  const value = input[name] === undefined ? fallback : input[name];
  if (blankDefault && (value === null || value === "" || value === undefined)) return fallback;
  if (typeof value !== "string" || !allowed.includes(value))
    throw argumentError("Field " + name + " accepts only the values: " + allowed.join(", ") + "; received " + JSON.stringify(value ?? "") + ".");
  return value;
}

/**
 * Tekst z pola po przycięciu; brak albo pusty napis daje pusty napis (pole nieobowiązkowe), inny
 * typ albo długość poza `low`–`high` to błąd.
 */
function textArgument(input: Record<string, unknown>, name: string, low: number, high: number): string {
  const value = input[name];
  if (value === undefined || value === null || (typeof value === "string" && value.trim() === "")) return "";
  if (typeof value !== "string") throw argumentError("Field " + name + " must be a string.");
  const trimmed = value.trim();
  if (trimmed.length < low || trimmed.length > high) throw argumentError("Field " + name + " must have from " + low + " to " + high + " characters; received " + trimmed.length + ".");
  return trimmed;
}

/** Lista napisów z pola albo `undefined`, gdy wartość nie jest listą napisów. */
function stringList(value: unknown): string[] | undefined {
  return Array.isArray(value) && value.every((item) => typeof item === "string") ? (value as string[]) : undefined;
}

export { argumentError, integerArgument, choiceArgument, textArgument, stringList };
