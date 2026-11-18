// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł odczytu argumentów wywołania (port pomocników rdzenia MCP). Odpowiada za pola tekstowe,
// liczbowe, logiczne i wyboru z zakresami i wartościami domyślnymi; naruszenie zgłasza
// ToolError invalid_argument z pełnym zdaniem.

import { ToolError } from "../tool.ts";

// --- Argumenty ---
/** Wejście wywołania narzędzia. */
type Args = Record<string, unknown>;

/**
 * Tekst po przycięciu; pusty albo brak daje "" (albo błąd, gdy wymagany); długość w zakresie
 * `low`–`high`.
 */
function textArgument(args: Args, name: string, required = false, low = 1, high = 100000): string {
  const value = args[name];
  if (value === undefined || value === null || (typeof value === "string" && !value.trim() && !required)) {
    if (required) throw new ToolError("invalid_argument", "Field " + name + " is required.");
    return "";
  }
  if (typeof value !== "string") throw new ToolError("invalid_argument", "Field " + name + " must be a string.");
  const trimmed = value.trim();
  if (trimmed.length < low || trimmed.length > high) throw new ToolError("invalid_argument", "Field " + name + " must have " + low + " to " + high + " characters; got " + trimmed.length + ".");
  return trimmed;
}

/** Liczba całkowita w zakresie; napis z cyframi jest akceptowany. */
function integerArgument(args: Args, name: string, fallback: number, low: number, high: number): number {
  let value: unknown = args[name] ?? fallback;
  if (typeof value === "string" && /^-?\d+$/.test(value.trim())) value = Number(value.trim());
  if (typeof value !== "number" || !Number.isInteger(value)) throw new ToolError("invalid_argument", "Field " + name + " must be an integer from " + low + " to " + high + ".");
  if (value < low || value > high) throw new ToolError("invalid_argument", "Field " + name + " must be within " + low + " to " + high + "; got " + value + ".");
  return value;
}

/** Liczba (także ułamkowa) w zakresie; napis z liczbą jest akceptowany. */
function numberArgument(args: Args, name: string, fallback: number, low: number, high: number): number {
  let value: unknown = args[name] ?? fallback;
  if (typeof value === "string") value = Number(value.trim());
  if (typeof value !== "number" || !Number.isFinite(value)) throw new ToolError("invalid_argument", "Field " + name + " must be a number from " + low + " to " + high + ".");
  if (value < low || value > high) throw new ToolError("invalid_argument", "Field " + name + " must be within " + low + " to " + high + "; got " + value + ".");
  return value;
}

/**
 * Wartość logiczna (także napisy "true"/"false"); `undefined` jako wartość domyślna dopuszcza
 * brak.
 */
function booleanArgument(args: Args, name: string, fallback: boolean | undefined): boolean | undefined {
  const value = args[name] ?? fallback;
  if (typeof value === "string" && ["true", "false"].includes(value.trim().toLowerCase())) return value.trim().toLowerCase() === "true";
  if (value === undefined && fallback === undefined) return undefined;
  if (typeof value !== "boolean") throw new ToolError("invalid_argument", "Field " + name + " must be true or false.");
  return value;
}

/** Wartość z listy dozwolonych; brak i pusty napis dają wartość domyślną. */
function choiceArgument(args: Args, name: string, allowed: readonly string[], fallback: string): string {
  const value = args[name];
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value !== "string" || !allowed.includes(value)) throw new ToolError("invalid_argument", "Field " + name + " accepts only: " + allowed.join(", ") + "; got " + JSON.stringify(value) + ".");
  return value;
}

export { textArgument, integerArgument, numberArgument, booleanArgument, choiceArgument };
export type { Args };
