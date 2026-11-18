// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wartości Pythona dla stanu trybów pracy. Odpowiada za odczyt i zapis JSON tak jak
// json.load i json.dump Pythona, z zachowaniem liczb zmiennoprzecinkowych o wartości całkowitej
// (0.0 zostaje 0.0), oraz za kopię głęboką, prawdziwość wartości, formatowanie `:g` i str().

import { compareCodePoints } from "../../../shared/python-json.ts";

// --- Liczba zmiennoprzecinkowa Pythona o wartości całkowitej ---
/** Liczba zmiennoprzecinkowa Pythona o wartości całkowitej (0.0), opakowana dla zapisu. */
class PythonFloat {
  readonly value: number;

  /** Tworzy opakowanie liczby zmiennoprzecinkowej. */
  constructor(value: number) {
    this.value = value;
  }
}

/** Wartość JSON stanu z opakowanymi floatami całkowitymi. */
type PyValue = null | boolean | number | string | PythonFloat | PyValue[] | PyDict;

/** Słownik Pythona z zachowaną kolejnością kluczy. */
type PyDict = { [key: string]: PyValue };

/** Float Pythona: całkowity i skończony w PythonFloat, ułamek jako liczba JS. */
function pyFloat(value: number): number | PythonFloat {
  return Number.isFinite(value) && Number.isInteger(value) ? new PythonFloat(value) : value;
}

/** Zwraca wartość liczbową z liczby albo opakowania; inne wartości dają NaN. */
function pyNumber(value: unknown): number {
  if (value instanceof PythonFloat) return value.value;
  if (typeof value === "number") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  return Number.NaN;
}

/** Czy wartość jest liczbą Pythona (także bool). */
function isPyNumber(value: unknown): boolean {
  return typeof value === "number" || value instanceof PythonFloat || typeof value === "boolean";
}

/** Czy wartość jest słownikiem Pythona. */
function isPyDict(value: unknown): value is PyDict {
  return typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof PythonFloat);
}

// --- Prawdziwość, kopia i str() ---
/** Prawdziwość jak bool() Pythona (NaN jest prawdziwe). */
function pyTruthy(value: unknown): boolean {
  if (value === null || value === undefined || value === false) return false;
  if (typeof value === "number") return value !== 0;
  if (value instanceof PythonFloat) return value.value !== 0;
  if (typeof value === "string") return value.length > 0;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") return Object.keys(value).length > 0;
  return true;
}

/** Kopia głęboka jak copy.deepcopy. */
function deepCopy<T>(value: T): T {
  if (value instanceof PythonFloat) return new PythonFloat(value.value) as T;
  if (Array.isArray(value)) return value.map((item) => deepCopy(item)) as T;
  if (isPyDict(value)) {
    const copy: PyDict = {};
    for (const [key, item] of Object.entries(value)) setKey(copy, key, deepCopy(item));
    return copy as T;
  }
  return value;
}

/** Ustawia klucz słownika bezpiecznie także dla nazw takich jak `__proto__`. */
function setKey(target: PyDict, key: string, value: PyValue): void {
  if (Object.hasOwn(target, key)) target[key] = value;
  else Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
}

/** Zapis liczby zmiennoprzecinkowej jak repr() Pythona (0.0, 1e+16, 1e-05, inf, nan). */
function floatRepr(value: number): string {
  if (Number.isNaN(value)) return "nan";
  if (value === Number.POSITIVE_INFINITY) return "inf";
  if (value === Number.NEGATIVE_INFINITY) return "-inf";
  const magnitude = Math.abs(value);
  if (magnitude !== 0 && (magnitude >= 1e16 || magnitude < 1e-4)) {
    const [mantissa = "0", exponent = "0"] = value.toExponential().split("e");
    const power = Number(exponent);
    return mantissa + "e" + (power < 0 ? "-" : "+") + String(Math.abs(power)).padStart(2, "0");
  }
  if (Number.isInteger(value)) return (Object.is(value, -0) ? "-" : "") + String(Math.abs(value)) + ".0";
  return String(value);
}

/** Tekst wartości jak str() Pythona. */
function pyStr(value: unknown): string {
  if (value === null || value === undefined) return "None";
  if (value === true) return "True";
  if (value === false) return "False";
  if (value instanceof PythonFloat) return floatRepr(value.value);
  if (typeof value === "number") return Number.isInteger(value) ? String(value) : floatRepr(value);
  if (typeof value === "string") return value;
  return pythonDumps(value as PyValue);
}

/** Formatowanie `format(x, "g")` Pythona. */
function formatG(value: unknown): string {
  const number = pyNumber(value);
  if (Number.isNaN(number)) return "nan";
  if (!Number.isFinite(number)) return number > 0 ? "inf" : "-inf";
  if (number === 0) return Object.is(number, -0) ? "-0" : "0";
  const [mantissa = "0", exponentText = "0"] = number.toExponential(5).split("e");
  const exponent = Number(exponentText);
  if (exponent < -4 || exponent >= 6) {
    const trimmed = mantissa.includes(".") ? mantissa.replace(/0+$/, "").replace(/\.$/, "") : mantissa;
    return trimmed + "e" + (exponent < 0 ? "-" : "+") + String(Math.abs(exponent)).padStart(2, "0");
  }
  const fixed = number.toFixed(Math.max(0, 5 - exponent));
  return fixed.includes(".") ? fixed.replace(/0+$/, "").replace(/\.$/, "") : fixed;
}

// --- Zapis JSON jak json.dumps ---
/** Zapis napisu JSON z ucieczką znaków spoza ASCII albo bez niej (ensure_ascii). */
function dumpString(text: string, ensureAscii: boolean): string {
  const quoted = JSON.stringify(text);
  if (!ensureAscii) return quoted;
  return quoted.replace(/[\u0080-\uffff]/g, (unit) => "\\u" + unit.charCodeAt(0).toString(16).padStart(4, "0"));
}

/** Zapis liczby jak json.dumps: liczby całkowite jako int, opakowania i ułamki jak repr float. */
function dumpNumber(value: number, isFloat: boolean): string {
  if (Number.isNaN(value)) return "NaN";
  if (value === Number.POSITIVE_INFINITY) return "Infinity";
  if (value === Number.NEGATIVE_INFINITY) return "-Infinity";
  if (!isFloat && Number.isInteger(value)) return Number.isSafeInteger(value) ? String(value) : BigInt(value).toString();
  return floatRepr(value);
}

/** Zapis jak json.dumps: separatory `, ` i `: `, opcjonalne sortowanie kluczy i ensure_ascii. */
function pythonDumps(value: PyValue | undefined, sortKeys = false, ensureAscii = true): string {
  if (value === null || value === undefined) return "null";
  if (value === true) return "true";
  if (value === false) return "false";
  if (value instanceof PythonFloat) return dumpNumber(value.value, true);
  if (typeof value === "number") return dumpNumber(value, false);
  if (typeof value === "string") return dumpString(value, ensureAscii);
  if (Array.isArray(value)) return "[" + value.map((item) => pythonDumps(item, sortKeys, ensureAscii)).join(", ") + "]";
  const entries = Object.entries(value);
  if (sortKeys) entries.sort(([left], [right]) => compareCodePoints(left, right));
  return "{" + entries.map(([key, item]) => dumpString(key, ensureAscii) + ": " + pythonDumps(item, sortKeys, ensureAscii)).join(", ") + "}";
}

/** Zapis z wcięciem jak json.dumps(indent=n). */
function pythonDumpsIndented(value: PyValue | undefined, indent: number, ensureAscii = true, sortKeys = false, level = 0): string {
  if (!Array.isArray(value) && !isPyDict(value)) return pythonDumps(value, sortKeys, ensureAscii);
  const inner = " ".repeat(indent * (level + 1));
  const outer = " ".repeat(indent * level);
  const parts = Array.isArray(value)
    ? value.map((item) => inner + pythonDumpsIndented(item, indent, ensureAscii, sortKeys, level + 1))
    : Object.entries(value)
        .sort(([left], [right]) => (sortKeys ? compareCodePoints(left, right) : 0))
        .map(([key, item]) => inner + dumpString(key, ensureAscii) + ": " + pythonDumpsIndented(item, indent, ensureAscii, sortKeys, level + 1));
  const [open, close] = Array.isArray(value) ? ["[", "]"] : ["{", "}"];
  return parts.length === 0 ? open + close : open + "\n" + parts.join(",\n") + "\n" + outer + close;
}

// --- Odczyt JSON jak json.loads ---
/** Błąd odczytu JSON odpowiadający JSONDecodeError (podklasie ValueError) Pythona. */
class PythonJsonError extends Error {
  /** Tworzy błąd z opisem i pozycją. */
  constructor(message: string, position: number) {
    super(`${message}: char ${position}`);
    this.name = "JSONDecodeError";
  }
}

/** Białe znaki dozwolone między elementami JSON w Pythonie. */
const JSON_WHITESPACE = new Set([" ", "\t", "\n", "\r"]);

/**
 * Odczyt tekstu jak json.loads Pythona (tryb ścisły): NaN, Infinity i -Infinity są dozwolone,
 * znaki sterujące w napisach i znak BOM na początku są błędem, powtórzony klucz bierze ostatnią
 * wartość, a liczba z kropką lub wykładnikiem o wartości całkowitej staje się PythonFloat.
 */
function parsePythonJson(text: string): PyValue {
  if (text.startsWith("\ufeff")) throw new PythonJsonError("Unexpected UTF-8 BOM (decode using utf-8-sig)", 0);
  let index = 0;
  const skip = (): void => {
    while (index < text.length && JSON_WHITESPACE.has(text[index] as string)) index++;
  };
  const fail = (message: string): never => {
    throw new PythonJsonError(message, index);
  };
  const parseString = (): string => {
    index++;
    let result = "";
    for (;;) {
      if (index >= text.length) fail("Unterminated string starting at");
      const character = text[index] as string;
      if (character === '"') {
        index++;
        return result;
      }
      if (character.charCodeAt(0) < 0x20) fail("Invalid control character at");
      if (character !== "\\") {
        result += character;
        index++;
        continue;
      }
      const escape = text[index + 1];
      const simple: Record<string, string> = { '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };
      if (escape !== undefined && escape in simple) {
        result += simple[escape];
        index += 2;
        continue;
      }
      if (escape === "u") {
        const hex = text.slice(index + 2, index + 6);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail("Invalid \\uXXXX escape");
        result += String.fromCharCode(Number.parseInt(hex, 16));
        index += 6;
        continue;
      }
      fail("Invalid \\escape");
    }
  };
  const parseValue = (): PyValue => {
    skip();
    const character = text[index];
    if (character === "{") {
      index++;
      const result: PyDict = {};
      skip();
      if (text[index] === "}") {
        index++;
        return result;
      }
      for (;;) {
        skip();
        if (text[index] !== '"') fail("Expecting property name enclosed in double quotes");
        const key = parseString();
        skip();
        if (text[index] !== ":") fail("Expecting ':' delimiter");
        index++;
        setKey(result, key, parseValue());
        skip();
        if (text[index] === ",") {
          const comma = index;
          index++;
          skip();
          if (text[index] === "}") {
            index = comma;
            fail("Illegal trailing comma before end of object");
          }
          continue;
        }
        if (text[index] === "}") {
          index++;
          return result;
        }
        fail("Expecting ',' delimiter");
      }
    }
    if (character === "[") {
      index++;
      const result: PyValue[] = [];
      skip();
      if (text[index] === "]") {
        index++;
        return result;
      }
      for (;;) {
        result.push(parseValue());
        skip();
        if (text[index] === ",") {
          const comma = index;
          index++;
          skip();
          if (text[index] === "]") {
            index = comma;
            fail("Illegal trailing comma before end of array");
          }
          continue;
        }
        if (text[index] === "]") {
          index++;
          return result;
        }
        fail("Expecting ',' delimiter");
      }
    }
    if (character === '"') return parseString();
    for (const [word, value] of [["true", true], ["false", false], ["null", null], ["NaN", Number.NaN], ["Infinity", Number.POSITIVE_INFINITY], ["-Infinity", Number.NEGATIVE_INFINITY]] as const) {
      if (text.startsWith(word, index)) {
        index += word.length;
        return value;
      }
    }
    const match = /^-?(?:0|[1-9][0-9]*)(\.[0-9]+)?([eE][-+]?[0-9]+)?/.exec(text.slice(index));
    if (!match) fail("Expecting value");
    const token = (match as RegExpExecArray)[0];
    index += token.length;
    const number = Number(token);
    if (match?.[1] !== undefined || match?.[2] !== undefined) return pyFloat(number);
    return number;
  };
  const value = parseValue();
  skip();
  if (index !== text.length) fail("Extra data");
  return value;
}

export { PythonFloat, PythonJsonError, pyFloat, pyNumber, isPyNumber, isPyDict, pyTruthy, deepCopy, setKey, floatRepr, pyStr, formatG, pythonDumps, pythonDumpsIndented, parsePythonJson };
export type { PyValue, PyDict };
