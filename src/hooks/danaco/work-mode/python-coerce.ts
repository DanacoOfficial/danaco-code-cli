// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/python-coerce.
//
// Odpowiedzialność: moduł rzutuje wartości pochodzące z danych JSON na liczby zmiennoprzecinkowe
// i całkowite zgodnie z semantyką funkcji `float()` oraz `int()` środowiska wykonawczego Python,
// zgłaszając ten sam rodzaj wyjątku co to środowisko.
//
// Zależności: moduł gate/python (wyjątki i reprezentacje), moduł work-mode/python-number
// (wyjątek przepełnienia), moduł work-mode/python-digits (parsowanie liczb) oraz moduł
// work-mode/python-value (klasa liczby zmiennoprzecinkowej).
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { PyTypeError, PyValueError, pyRepr, pyTypeName } from "../gate/python.ts";
import { PythonOverflowError } from "./python-number.ts";
import { pythonFloatOrNull, pythonIntOrNull } from "./python-digits.ts";
import { PythonFloat } from "./python-value.ts";

/**
 * Rzutuje przekazaną wartość na liczbę zmiennoprzecinkową zgodnie z semantyką funkcji `float()`
 * środowiska wykonawczego Python.
 *
 * @param value Wartość wejściowa: wartość logiczna, liczba, liczba zmiennoprzecinkowa Python albo
 *   łańcuch znaków reprezentujący liczbę.
 * @returns Liczba zmiennoprzecinkowa będąca wynikiem rzutowania.
 * @throws PyValueError, gdy łańcucha znaków nie da się odczytać jako liczby; PyTypeError, gdy typ
 *   wartości nie podlega rzutowaniu na liczbę zmiennoprzecinkową.
 */
function floatOf(value: unknown): number {
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value instanceof PythonFloat) return value.value;
  if (typeof value === "number") return value;
  if (typeof value === "string") {
    const parsed = pythonFloatOrNull(value);
    if (parsed === null) throw new PyValueError(`could not convert string to float: ${pyRepr(value)}`);
    return parsed;
  }
  throw new PyTypeError(`float() argument must be a string or a real number, not '${pyTypeName(value)}'`);
}

/**
 * Rzutuje przekazaną wartość na liczbę całkowitą zgodnie z semantyką funkcji `int()` środowiska
 * wykonawczego Python, obcinając część ułamkową liczb.
 *
 * @param value Wartość wejściowa: wartość logiczna, liczba, liczba zmiennoprzecinkowa Python albo
 *   łańcuch znaków reprezentujący liczbę całkowitą.
 * @returns Liczba całkowita będąca wynikiem rzutowania.
 * @throws PyValueError, gdy wartość jest nieliczbą (NaN) albo łańcucha nie da się odczytać jako liczby
 *   całkowitej; PythonOverflowError przy wartości nieskończonej; PyTypeError dla typu nieobsługiwanego.
 */
function intOf(value: unknown): number {
  if (typeof value === "boolean") return value ? 1 : 0;
  const number = value instanceof PythonFloat ? value.value : typeof value === "number" ? value : null;
  if (number !== null) {
    if (Number.isNaN(number)) throw new PyValueError("cannot convert float NaN to integer");
    if (!Number.isFinite(number)) throw new PythonOverflowError("cannot convert float infinity to integer");
    return Math.trunc(number);
  }
  if (typeof value === "string") {
    const parsed = pythonIntOrNull(value);
    if (parsed === null) throw new PyValueError(`invalid literal for int() with base 10: ${pyRepr(value)}`);
    return Number(parsed);
  }
  throw new PyTypeError(`int() argument must be a string, a bytes-like object or a real number, not '${pyTypeName(value)}'`);
}

export { floatOf, intOf };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
