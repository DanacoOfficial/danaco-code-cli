// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/python-number.
//
// Odpowiedzialność: moduł realizuje operacje liczbowe zgodne z semantyką środowiska wykonawczego
// Python — zaokrąglanie do liczby parzystej przy remisie, formatowanie z ustaloną liczbą miejsc
// po przecinku oraz konwersje odpowiadające funkcjom `float()` i `int()`.
//
// Zależności: moduł python-format, moduł python-os (wyjątki), moduł gate/python oraz
// moduły work-mode python-value i python-process.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { PYTHON_SPACE_CLASS } from "../python-format.ts";
import { PythonTypeError, PythonValueError } from "../python-os.ts";
import { pyRepr, pyTypeName } from "../gate/python.ts";
import { PythonFloat, pyNumber } from "./python-value.ts";
import { decimalValue, pythonInt } from "./python-process.ts";

/** Klasa dotyczy: wyjątek odwzorowujący `OverflowError`, zgłaszany przy konwersji wartości nieskończonej na liczbę całkowitą. */
class PythonOverflowError extends Error {
  override name = "OverflowError";
}

/**
 * Rozkłada skończoną liczbę na całkowitą mantysę i wykładnik dwójkowy (wartość = mantysa *
 * 2^wykładnik).
 */
function decompose(value: number): { mantissa: bigint; exponent: number } {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, Math.abs(value));
  const bits = view.getBigUint64(0);
  const exponentBits = Number((bits >> 52n) & 0x7ffn);
  const fraction = bits & 0xfffffffffffffn;
  if (exponentBits === 0) return { mantissa: fraction, exponent: -1074 };
  return { mantissa: fraction | (1n << 52n), exponent: exponentBits - 1075 };
}

/** Funkcja dotyczy: iloraz `numerator / denominator` zaokrąglony do parzystej przy dokładnym remisie. */
function divideHalfEven(numerator: bigint, denominator: bigint): bigint {
  const quotient = numerator / denominator;
  const doubled = (numerator % denominator) * 2n;
  if (doubled > denominator || (doubled === denominator && quotient % 2n === 1n)) return quotient + 1n;
  return quotient;
}

/**
 * Formatuje liczbę z ustaloną liczbą miejsc po przecinku zgodnie z semantyką zapisu
 * `f"{value:.{digits}f}"`: dokładne zaokrąglenie wartości binarnej, remis do liczby parzystej oraz
 * znak minus również dla ujemnego zera.
 *
 * @param value Formatowana liczba.
 * @param digits Liczba miejsc po przecinku.
 * @returns Tekstowa reprezentacja liczby; wartości specjalne zapisywane są jako nan, inf albo -inf.
 */
function formatFixed(value: number, digits: number): string {
  if (Number.isNaN(value)) return "nan";
  if (!Number.isFinite(value)) return value > 0 ? "inf" : "-inf";
  const { mantissa, exponent } = decompose(value);
  const scaled = mantissa * 10n ** BigInt(digits);
  const rounded = exponent >= 0 ? scaled << BigInt(exponent) : divideHalfEven(scaled, 1n << BigInt(-exponent));
  const text = rounded.toString().padStart(digits + 1, "0");
  const sign = value < 0 || Object.is(value, -0) ? "-" : "";
  return digits === 0 ? sign + text : `${sign}${text.slice(0, -digits)}.${text.slice(-digits)}`;
}

/**
 * Zaokrągla liczbę do najbliższej liczby całkowitej zgodnie z semantyką funkcji `round()` dla
 * jednego argumentu, rozstrzygając remis na korzyść liczby parzystej.
 *
 * @param value Zaokrąglana liczba, wartość logiczna albo liczba zmiennoprzecinkowa Python.
 * @returns Zaokrąglona liczba całkowita.
 * @throws PythonValueError dla wartości nieliczbowej; PythonOverflowError dla wartości nieskończonej.
 */
function pythonRound(value: number | boolean | PythonFloat): number {
  const number = pyNumber(value);
  if (Number.isNaN(number)) throw new PythonValueError("cannot convert float NaN to integer");
  if (!Number.isFinite(number)) throw new PythonOverflowError("cannot convert float infinity to integer");
  const floor = Math.floor(number);
  const difference = number - floor;
  if (difference > 0.5) return floor + 1;
  if (difference === 0.5) return floor % 2 === 0 ? floor : floor + 1;
  return floor;
}

const EDGE_SPACE = new RegExp(`^[${PYTHON_SPACE_CLASS}]+|[${PYTHON_SPACE_CLASS}]+$`, "gu");

/**
 * Odczytuje liczbę zmiennoprzecinkową z tekstu zgodnie z semantyką funkcji `float()`.
 *
 * @param text Tekst reprezentujący liczbę zmiennoprzecinkową.
 * @returns Odczytana liczba zmiennoprzecinkowa.
 * @throws PythonValueError, gdy tekst nie należy do gramatyki liczb zmiennoprzecinkowych.
 */
function parseFloatText(text: string): number {
  const trimmed = text.replace(EDGE_SPACE, "");
  const match = /^([+-]?)(.*)$/su.exec(trimmed) as RegExpExecArray;
  const sign = match[1] === "-" ? -1 : 1;
  const body = match[2] as string;
  const lowered = body.toLowerCase();
  if (lowered === "inf" || lowered === "infinity") return sign * Number.POSITIVE_INFINITY;
  if (lowered === "nan") return Number.NaN;
  const ascii = body.replace(/\p{Nd}/gu, (digit) => String(decimalValue(digit)));
  const valid = /^(?:\d+(?:_\d+)*(?:\.(?:\d+(?:_\d+)*)?)?|\.\d+(?:_\d+)*)(?:[eE][+-]?\d+(?:_\d+)*)?$/.test(ascii);
  if (!valid) throw new PythonValueError(`could not convert string to float: ${pyRepr(text)}`);
  return sign * Number(ascii.replaceAll("_", ""));
}

/**
 * Konwertuje wartość na liczbę całkowitą zgodnie z semantyką funkcji `int()`.
 *
 * @param value Wartość logiczna, liczba, liczba zmiennoprzecinkowa Python albo tekst.
 * @returns Liczba całkowita będąca wynikiem konwersji.
 * @throws PythonValueError dla wartości nieliczbowej, PythonOverflowError dla wartości nieskończonej
 *   Funkcja dotyczy: oraz PythonTypeError dla typu nieobsługiwanego.
 */
function toInteger(value: unknown): number {
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value instanceof PythonFloat || typeof value === "number") {
    const number = pyNumber(value);
    if (Number.isNaN(number)) throw new PythonValueError("cannot convert float NaN to integer");
    if (!Number.isFinite(number)) throw new PythonOverflowError("cannot convert float infinity to integer");
    return Math.trunc(number);
  }
  if (typeof value === "string") return pythonInt(value);
  throw new PythonTypeError(`int() argument must be a string, a bytes-like object or a real number, not '${pyTypeName(value)}'`);
}

/**
 * Zapisuje liczbę całkowitą z grupowaniem tysięcy oddzielonym znakiem spacji.
 *
 * @param value Formatowana liczba całkowita.
 * @returns Tekstowa reprezentacja liczby z grupowaniem tysięcy.
 */
function groupThousands(value: number): string {
  const digits = String(Math.abs(value)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return (value < 0 ? "-" : "") + digits;
}

export { PythonOverflowError, formatFixed, pythonRound, parseFloatText, toInteger, groupThousands };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
