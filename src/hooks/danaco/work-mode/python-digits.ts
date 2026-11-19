// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Odpowiedniki `isdigit()`, `int()` i `float()` Pythona dla cyfr Unicode.

import { PythonValueError } from "../guards/python-os.ts";
import { pythonStrip } from "../python-format.ts";

/** Zera bloków cyfr dziesiętnych Unicode (dziesięć kolejnych cyfr w bloku). */
const DECIMAL_ZEROS: readonly number[] = [
  0x30, 0x660, 0x6f0, 0x7c0, 0x966, 0x9e6, 0xa66, 0xae6, 0xb66, 0xbe6, 0xc66, 0xce6, 0xd66, 0xde6, 0xe50, 0xed0, 0xf20, 0x1040, 0x1090,
  0x17e0, 0x1810, 0x1946, 0x19d0, 0x1a80, 0x1a90, 0x1b50, 0x1bb0, 0x1c40, 0x1c50, 0xa620, 0xa8d0, 0xa900, 0xa9d0, 0xa9f0, 0xaa50, 0xabf0,
  0xff10, 0x104a0, 0x10d30, 0x10d40, 0x11066, 0x110f0, 0x11136, 0x111d0, 0x112f0, 0x11450, 0x114d0, 0x11650, 0x116c0, 0x116d0, 0x116da,
  0x11730, 0x118e0, 0x11950, 0x11bf0, 0x11c50, 0x11d50, 0x11da0, 0x11f50, 0x16130, 0x16a60, 0x16ac0, 0x16b50, 0x16d70, 0x1ccf0, 0x1d7ce,
  0x1d7d8, 0x1d7e2, 0x1d7ec, 0x1d7f6, 0x1e140, 0x1e2f0, 0x1e4f0, 0x1e5f1, 0x1e950, 0x1fbf0,
];

/** Cyfry `isdigit()` bez wartości dziesiętnej (indeksy, cyfry w kółkach). */
const DIGIT_RANGES: readonly (readonly [number, number])[] = [
  [178, 179], [185, 185], [4969, 4977], [6618, 6618], [8304, 8304], [8308, 8313], [8320, 8329], [9312, 9320], [9332, 9340],
  [9352, 9360], [9450, 9450], [9461, 9469], [9471, 9471], [10102, 10110], [10112, 10120], [10122, 10130], [68160, 68163],
  [69216, 69224], [69714, 69722], [127232, 127242],
];

function decimalValue(codePoint: number): number {
  if (!/^\p{Nd}$/u.test(String.fromCodePoint(codePoint))) return -1;
  let start = -1;
  for (const zero of DECIMAL_ZEROS) if (zero <= codePoint && zero > start) start = zero;
  return start >= 0 && codePoint - start <= 9 ? codePoint - start : -1;
}

function isDigitCharacter(codePoint: number): boolean {
  if (decimalValue(codePoint) >= 0) return true;
  return DIGIT_RANGES.some(([low, high]) => codePoint >= low && codePoint <= high);
}

/** Odpowiednik `text.isdigit()`. */
function pythonIsDigit(text: string): boolean {
  if (text === "") return false;
  for (const char of text) if (!isDigitCharacter(char.codePointAt(0) as number)) return false;
  return true;
}

/**
 * Odpowiednik `int(text)` po `isdigit()`; cyfry bez wartości dziesiętnej dają błąd jak
 * `ValueError`.
 */
function pythonIntFromDigits(text: string): bigint {
  let ascii = "";
  for (const char of text) {
    const value = decimalValue(char.codePointAt(0) as number);
    if (value < 0) throw new PythonValueError(`invalid literal for int() with base 10: '${text}'`);
    ascii += String(value);
  }
  return BigInt(ascii);
}

/** Odpowiednik `float(text)`: liczba albo null, gdy `float` rzuciłby `ValueError`. */
function pythonFloatOrNull(text: string): number | null {
  let ascii = "";
  for (const char of pythonStrip(text)) {
    const value = decimalValue(char.codePointAt(0) as number);
    ascii += value >= 0 ? String(value) : char;
  }
  const lower = ascii.toLowerCase();
  if (/^[+-]?(?:inf|infinity)$/.test(lower)) return lower.startsWith("-") ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY;
  if (/^[+-]?nan$/.test(lower)) return Number.NaN;
  const digits = "[0-9]+(?:_[0-9]+)*";
  const pattern = new RegExp(`^[+-]?(?:${digits}(?:\\.(?:${digits})?)?|\\.${digits})(?:[eE][+-]?${digits})?$`);
  return pattern.test(ascii) ? Number(ascii.replaceAll("_", "")) : null;
}

/**
 * Odpowiednik `int(text)` dla napisu: liczba (BigInt) albo null, gdy `int` rzuciłby `ValueError`.
 */
function pythonIntOrNull(text: string): bigint | null {
  let ascii = "";
  for (const char of pythonStrip(text)) {
    const value = decimalValue(char.codePointAt(0) as number);
    ascii += value >= 0 ? String(value) : char;
  }
  return /^[+-]?[0-9]+(?:_[0-9]+)*$/.test(ascii) ? BigInt(ascii.replaceAll("_", "")) : null;
}

export { pythonIsDigit, pythonIntFromDigits, pythonFloatOrNull, pythonIntOrNull };
