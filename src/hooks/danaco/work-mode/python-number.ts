// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Liczby według Pythona: zaokrąglanie do parzystej, format `.Nf`, `float()` i `int()`.

import { PYTHON_SPACE_CLASS } from "../python-format.ts";
import { PythonTypeError, PythonValueError } from "../guards/python-os.ts";
import { pyRepr, pyTypeName } from "../gate/python.ts";
import { PythonFloat, pyNumber } from "./python-value.ts";
import { decimalValue, pythonInt } from "./python-process.ts";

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

/** Iloraz `numerator / denominator` zaokrąglony do parzystej przy dokładnym remisie. */
function divideHalfEven(numerator: bigint, denominator: bigint): bigint {
  const quotient = numerator / denominator;
  const doubled = (numerator % denominator) * 2n;
  if (doubled > denominator || (doubled === denominator && quotient % 2n === 1n)) return quotient + 1n;
  return quotient;
}

/**
 * Odpowiednik `f"{value:.{digits}f}"`: dokładne zaokrąglenie wartości binarnej, remis do
 * parzystej, znak minus także dla -0.0.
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
 * Odpowiednik `round(x)` dla jednego argumentu: do najbliższej całkowitej, remis do parzystej.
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

/** Odpowiednik `float(text)`; napis spoza gramatyki rzuca `ValueError`. */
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

/** Odpowiednik `int(value)` dla liczby, wartości logicznej i napisu. */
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

/** Odpowiednik `f"{value:,}".replace(",", " ")` dla liczby całkowitej. */
function groupThousands(value: number): string {
  const digits = String(Math.abs(value)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return (value < 0 ? "-" : "") + digits;
}

export { PythonOverflowError, formatFixed, pythonRound, parseFloatText, toInteger, groupThousands };
