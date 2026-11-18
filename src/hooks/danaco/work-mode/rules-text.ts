// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Operacje tekstowe i plikowe w semantyce Pythona dla reguł trybów pracy: lstrip, rsplit,
// float(), format `:.Nf`, glob.glob.

import { lstatSync, readdirSync, statSync } from "node:fs";
import { fnmatch } from "../gate/python.ts";
import { pythonStrip } from "../python-format.ts";

/** Jak `str.lstrip(znaki)`. */
function leftStripChars(text: string, characters: string): string {
  let start = 0;
  while (start < text.length && characters.includes(text[start] ?? "")) start++;
  return text.slice(start);
}

/** Jak `tekst.rsplit(separator, 1)[-1]`. */
function lastSegment(text: string, separator: string): string {
  const index = text.lastIndexOf(separator);
  return index < 0 ? text : text.slice(index + separator.length);
}

const FLOAT_DECIMAL = /^[+-]?(?:\d+(?:_\d+)*(?:\.(?:\d+(?:_\d+)*)?)?|\.\d+(?:_\d+)*)(?:[eE][+-]?\d+(?:_\d+)*)?$/;
const FLOAT_SPECIAL = /^[+-]?(?:inf|infinity|nan)$/i;

/** Jak `float(tekst)`: liczba albo null, gdy Python zgłosiłby ValueError. */
function parseFloatText(text: string): number | null {
  const trimmed = pythonStrip(text);
  if (FLOAT_SPECIAL.test(trimmed)) {
    const lower = trimmed.toLowerCase();
    if (lower.endsWith("nan")) return Number.NaN;
    return lower.startsWith("-") ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY;
  }
  if (!FLOAT_DECIMAL.test(trimmed)) return null;
  return Number(trimmed.replaceAll("_", ""));
}

/** Mantysa i wykładnik dwójkowy liczby (wartość = m · 2^e). */
function decompose(value: number): { mantissa: bigint; exponent: number } {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value);
  const bits = view.getBigUint64(0);
  const exponentBits = Number((bits >> 52n) & 0x7ffn);
  const fraction = bits & 0xfffffffffffffn;
  if (exponentBits === 0) return { mantissa: fraction, exponent: -1074 };
  return { mantissa: fraction | (1n << 52n), exponent: exponentBits - 1075 };
}

/** Jak `format(x, ".Nf")`: wynik dokładny, remis zaokrąglany do parzystej. */
function formatFixed(value: number, digits: number): string {
  if (Number.isNaN(value)) return "nan";
  if (value === Number.POSITIVE_INFINITY) return "inf";
  if (value === Number.NEGATIVE_INFINITY) return "-inf";
  const negative = value < 0 || Object.is(value, -0);
  const { mantissa, exponent } = decompose(Math.abs(value));
  const scaled = mantissa * 10n ** BigInt(digits);
  let quotient: bigint;
  if (exponent >= 0) {
    quotient = scaled << BigInt(exponent);
  } else {
    const divisor = 1n << BigInt(-exponent);
    quotient = scaled / divisor;
    const twice = (scaled % divisor) * 2n;
    if (twice > divisor || (twice === divisor && quotient % 2n === 1n)) quotient += 1n;
  }
  let text = quotient.toString();
  if (digits > 0) {
    text = text.padStart(digits + 1, "0");
    text = text.slice(0, text.length - digits) + "." + text.slice(text.length - digits);
  }
  return (negative ? "-" : "") + text;
}

/** Czy człon wzorca ma znaki specjalne. */
function hasMagic(part: string): boolean {
  return /[*?[]/.test(part);
}

/** Nazwy wpisów katalogu; błąd odczytu daje pustą listę. */
function entryNames(directory: string): string[] {
  try {
    return readdirSync(directory === "" ? "." : directory);
  } catch {
    return [];
  }
}

/** Czy ścieżka jest katalogiem (z podążaniem za dowiązaniem). */
function directoryExists(path: string): boolean {
  try {
    return statSync(path === "" ? "." : path).isDirectory();
  } catch {
    return false;
  }
}

/** Czy wpis istnieje (bez podążania za dowiązaniem). */
function entryExists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/** Łączy katalog z nazwą. */
function joinName(directory: string, name: string): string {
  if (directory === "") return name;
  return directory.endsWith("/") ? directory + name : directory + "/" + name;
}

/** Katalog i wszystkie podkatalogi bez ukrytych. */
function recursiveDirectories(directory: string, includeSelf: boolean): string[] {
  const result: string[] = includeSelf ? [directory] : [];
  for (const name of entryNames(directory).sort()) {
    if (name.startsWith(".")) continue;
    const child = joinName(directory, name);
    if (directoryExists(child)) result.push(child, ...recursiveDirectories(child, false));
  }
  return result;
}

/** Rozwija kolejne człony wzorca od katalogu bazowego. */
function expandParts(base: string, parts: string[], recursive: boolean): string[] {
  if (parts.length === 0) return base === "" ? [] : [base];
  const [head = "", ...rest] = parts;
  if (rest.length === 0 && head === "") return directoryExists(base) ? [joinName(base, "")] : [];
  if (recursive && head === "**") {
    const result: string[] = [];
    for (const directory of recursiveDirectories(base, true)) {
      if (rest.length > 0) {
        result.push(...expandParts(directory, rest, recursive));
        continue;
      }
      if (directory !== "") result.push(joinName(directory, ""));
      for (const name of entryNames(directory).sort()) {
        if (!name.startsWith(".") && !directoryExists(joinName(directory, name))) result.push(joinName(directory, name));
      }
    }
    return result;
  }
  if (!hasMagic(head)) {
    const next = joinName(base, head);
    if (rest.length === 0) return entryExists(next) ? [next] : [];
    return directoryExists(next) ? expandParts(next, rest, recursive) : [];
  }
  const result: string[] = [];
  for (const name of entryNames(base).sort()) {
    if ((name.startsWith(".") && !head.startsWith(".")) || !fnmatch(name, head)) continue;
    const next = joinName(base, name);
    if (rest.length === 0) result.push(next);
    else if (directoryExists(next)) result.push(...expandParts(next, rest, recursive));
  }
  return result;
}

/** Jak `glob.glob(wzorzec, recursive=rekurencyjnie)`: `**` obejmuje zero lub więcej katalogów. */
function globPaths(pattern: string, recursive: boolean): string[] {
  if (pattern === "") return [];
  const absolute = pattern.startsWith("/");
  const parts = pattern.split("/");
  return expandParts(absolute ? "/" : "", absolute ? parts.slice(1) : parts, recursive);
}

export { leftStripChars, lastSegment, parseFloatText, formatFixed, globPaths, entryExists, directoryExists };
