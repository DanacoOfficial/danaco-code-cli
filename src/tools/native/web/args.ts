// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: web/args (program web narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł waliduje i normalizuje argumenty wywołań narzędzi sieciowych,
//   sprowadzając wartości wejściowe do typu tekstowego, całkowitego, liczbowego, logicznego
//   oraz wyboru z listy dozwolonej, i zgłasza błąd argumentu przy naruszeniu ograniczeń.
// Zależności: klasa błędu `ToolError` z sektora współdzielonego narzędzi natywnych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ToolError } from "../core/index.ts";

/** Wejście wywołania narzędzia. */
type Args = Record<string, unknown>;

/**
 * Tekst po przycięciu; pusty albo brak daje "" (albo błąd, gdy wymagany); długość w zakresie
 * `low`–`high`.
 */
function textArgument(args: Args, name: string, required = false, low = 1, high = 100000): string {
  const value = args[name];
  if (value === undefined || value === null || (typeof value === "string" && !value.trim() && !required)) {
    if (required) throw new ToolError("invalid_argument", "Pole " + name + " jest wymagane.");
    return "";
  }
  if (typeof value !== "string") throw new ToolError("invalid_argument", "Pole " + name + " musi być napisem.");
  const trimmed = value.trim();
  if (trimmed.length < low || trimmed.length > high) throw new ToolError("invalid_argument", "Pole " + name + " musi mieć od " + low + " do " + high + " znaków; podano " + trimmed.length + ".");
  return trimmed;
}

/** Liczba całkowita w zakresie; napis z cyframi jest akceptowany. */
function integerArgument(args: Args, name: string, fallback: number, low: number, high: number): number {
  let value: unknown = args[name] ?? fallback;
  if (typeof value === "string" && /^-?\d+$/.test(value.trim())) value = Number(value.trim());
  if (typeof value !== "number" || !Number.isInteger(value)) throw new ToolError("invalid_argument", "Pole " + name + " musi być liczbą całkowitą od " + low + " do " + high + ".");
  if (value < low || value > high) throw new ToolError("invalid_argument", "Pole " + name + " musi mieścić się w zakresie od " + low + " do " + high + "; podano " + value + ".");
  return value;
}

/** Liczba (także ułamkowa) w zakresie; napis z liczbą jest akceptowany. */
function numberArgument(args: Args, name: string, fallback: number, low: number, high: number): number {
  let value: unknown = args[name] ?? fallback;
  if (typeof value === "string") value = Number(value.trim());
  if (typeof value !== "number" || !Number.isFinite(value)) throw new ToolError("invalid_argument", "Pole " + name + " musi być liczbą od " + low + " do " + high + ".");
  if (value < low || value > high) throw new ToolError("invalid_argument", "Pole " + name + " musi mieścić się w zakresie od " + low + " do " + high + "; podano " + value + ".");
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
  if (typeof value !== "boolean") throw new ToolError("invalid_argument", "Pole " + name + " musi mieć wartość true albo false.");
  return value;
}

/** Wartość z listy dozwolonych; brak i pusty napis dają wartość domyślną. */
function choiceArgument(args: Args, name: string, allowed: readonly string[], fallback: string): string {
  const value = args[name];
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value !== "string" || !allowed.includes(value)) throw new ToolError("invalid_argument", "Pole " + name + " przyjmuje tylko: " + allowed.join(", ") + "; podano " + JSON.stringify(value) + ".");
  return value;
}

export { textArgument, integerArgument, numberArgument, booleanArgument, choiceArgument };
export type { Args };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
