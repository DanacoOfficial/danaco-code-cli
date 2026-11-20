// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/python-value.
//
// Odpowiedzialność: moduł reprezentuje wartości stanu trybu pracy zgodnie z semantyką środowiska
// wykonawczego Python oraz realizuje odczyt i zapis JSON odpowiadający funkcjom `json.load` i
// `json.dump`, w tym zachowanie liczb zmiennoprzecinkowych o wartości całkowitej, kopiowanie
// głębokie, ocenę prawdziwości wartości oraz formatowanie i reprezentacje tekstowe.
//
// Zależności: moduł shared/python-json (porównywanie kluczy według punktów kodowych).
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { compareCodePoints } from "../../../shared/python-json.ts";

/**
 * Opakowanie liczby zmiennoprzecinkowej o wartości całkowitej, zachowujące jej charakter
 * zmiennoprzecinkowy przy zapisie zgodnie z semantyką środowiska wykonawczego Python.
 */
class PythonFloat {
  readonly value: number;

  /**
   * Tworzy opakowanie liczby zmiennoprzecinkowej.
   *
   * @param value Opakowywana liczba zmiennoprzecinkowa.
   */
  constructor(value: number) {
    this.value = value;
  }
}

/** Wartość JSON stanu z opakowanymi floatami całkowitymi. */
type PyValue = null | boolean | number | string | PythonFloat | PyValue[] | PyDict;

/** Słownik Pythona z zachowaną kolejnością kluczy. */
type PyDict = { [key: string]: PyValue };

/**
 * Reprezentuje liczbę jako wartość zmiennoprzecinkową zgodną z semantyką Python.
 *
 * @param value Liczba wejściowa.
 * @returns Opakowanie PythonFloat dla liczby całkowitej i skończonej, a dla pozostałych wartości
 *   liczba bez opakowania.
 */
function pyFloat(value: number): number | PythonFloat {
  return Number.isFinite(value) && Number.isInteger(value) ? new PythonFloat(value) : value;
}

/**
 * Wyznacza wartość liczbową z liczby, wartości logicznej albo opakowania liczby zmiennoprzecinkowej.
 *
 * @param value Wartość wejściowa.
 * @returns Wartość liczbowa; wartość nieliczbowa (NaN) dla wartości, która nie jest liczbą.
 */
function pyNumber(value: unknown): number {
  if (value instanceof PythonFloat) return value.value;
  if (typeof value === "number") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  return Number.NaN;
}

/**
 * Rozstrzyga, czy wartość jest liczbą w rozumieniu środowiska wykonawczego Python, w tym wartością
 * logiczną.
 *
 * @param value Wartość poddawana sprawdzeniu.
 * @returns Wartość prawda, gdy wartość jest liczbą, liczbą zmiennoprzecinkową Python albo wartością
 *   logiczną.
 */
function isPyNumber(value: unknown): boolean {
  return typeof value === "number" || value instanceof PythonFloat || typeof value === "boolean";
}

/**
 * Rozstrzyga, czy wartość jest słownikiem w rozumieniu środowiska wykonawczego Python.
 *
 * @param value Wartość poddawana sprawdzeniu.
 * @returns Wartość prawda, gdy wartość jest słownikiem, a nie tablicą ani opakowaniem liczby.
 */
function isPyDict(value: unknown): value is PyDict {
  return typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof PythonFloat);
}

/**
 * Ocenia prawdziwość wartości zgodnie z semantyką funkcji `bool()`, w której wartość nieliczbowa
 * (NaN) jest prawdziwa.
 *
 * @param value Wartość poddawana ocenie.
 * @returns Wartość prawda, gdy wartość jest prawdziwa; w przeciwnym razie wartość fałsz.
 */
function pyTruthy(value: unknown): boolean {
  if (value === null || value === undefined || value === false) return false;
  if (typeof value === "number") return value !== 0;
  if (value instanceof PythonFloat) return value.value !== 0;
  if (typeof value === "string") return value.length > 0;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") return Object.keys(value).length > 0;
  return true;
}

/**
 * Tworzy kopię głęboką wartości zgodnie z semantyką funkcji `copy.deepcopy`.
 *
 * @param value Wartość do skopiowania.
 * @returns Niezależna kopia głęboka wartości.
 */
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

/**
 * Ustawia wartość klucza słownika w sposób bezpieczny także dla nazw zarezerwowanych prototypu.
 *
 * @param target Słownik modyfikowany w miejscu.
 * @param key Klucz ustawianego pola.
 * @param value Wartość zapisywana pod kluczem.
 * @returns Brak wartości; zapis klucza jest efektem ubocznym na słowniku docelowym.
 */
function setKey(target: PyDict, key: string, value: PyValue): void {
  if (Object.hasOwn(target, key)) target[key] = value;
  else Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
}

/**
 * Składa reprezentację tekstową liczby zmiennoprzecinkowej zgodnie z semantyką funkcji `repr()`.
 *
 * @param value Liczba zmiennoprzecinkowa.
 * @returns Reprezentacja tekstowa liczby, w tym zapis wykładniczy oraz wartości specjalne.
 */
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

/**
 * Składa reprezentację tekstową wartości zgodnie z semantyką funkcji `str()`.
 *
 * @param value Wartość wejściowa.
 * @returns Reprezentacja tekstowa wartości.
 */
function pyStr(value: unknown): string {
  if (value === null || value === undefined) return "None";
  if (value === true) return "True";
  if (value === false) return "False";
  if (value instanceof PythonFloat) return floatRepr(value.value);
  if (typeof value === "number") return Number.isInteger(value) ? String(value) : floatRepr(value);
  if (typeof value === "string") return value;
  return pythonDumps(value as PyValue);
}

/**
 * Formatuje liczbę zgodnie z semantyką formatowania `format(x, "g")`.
 *
 * @param value Wartość liczbowa albo jej opakowanie.
 * @returns Tekstowa reprezentacja liczby w formacie ogólnym.
 */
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

/**
 * Zapisuje łańcuch znaków jako literal JSON, opcjonalnie stosując ucieczkę znaków spoza ASCII.
 *
 * @param text Zapisywany łańcuch znaków.
 * @param ensureAscii Znacznik wymuszający ucieczkę znaków spoza ASCII.
 * @returns Literal JSON łańcucha znaków.
 */
function dumpString(text: string, ensureAscii: boolean): string {
  const quoted = JSON.stringify(text);
  if (!ensureAscii) return quoted;
  return quoted.replace(/[\u0080-\uffff]/g, (unit) => "\\u" + unit.charCodeAt(0).toString(16).padStart(4, "0"));
}

/**
 * Zapisuje liczbę jako literal JSON zgodnie z semantyką funkcji `json.dumps`.
 *
 * @param value Zapisywana liczba.
 * @param isFloat Znacznik traktowania liczby jako zmiennoprzecinkowej.
 * @returns Literal JSON liczby, w tym wartości specjalne.
 */
function dumpNumber(value: number, isFloat: boolean): string {
  if (Number.isNaN(value)) return "NaN";
  if (value === Number.POSITIVE_INFINITY) return "Infinity";
  if (value === Number.NEGATIVE_INFINITY) return "-Infinity";
  if (!isFloat && Number.isInteger(value)) return Number.isSafeInteger(value) ? String(value) : BigInt(value).toString();
  return floatRepr(value);
}

/**
 * Zapisuje wartość jako tekst JSON zgodnie z semantyką funkcji `json.dumps`, stosując separatory
 * pary i klucza oraz opcjonalne sortowanie kluczy i ucieczkę znaków spoza ASCII.
 *
 * @param value Zapisywana wartość albo wartość pusta.
 * @param sortKeys Znacznik sortowania kluczy słowników.
 * @param ensureAscii Znacznik wymuszający ucieczkę znaków spoza ASCII.
 * @returns Tekst JSON wartości.
 */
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

/**
 * Zapisuje wartość jako tekst JSON z wcięciem zgodnie z semantyką funkcji `json.dumps` z parametrem
 * wcięcia.
 *
 * @param value Zapisywana wartość albo wartość pusta.
 * @param indent Liczba spacji wcięcia na poziom zagnieżdżenia.
 * @param ensureAscii Znacznik wymuszający ucieczkę znaków spoza ASCII.
 * @param sortKeys Znacznik sortowania kluczy słowników.
 * @param level Bieżący poziom zagnieżdżenia.
 * @returns Tekst JSON wartości z wcięciem.
 */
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

/** Wyjątek odczytu JSON odwzorowujący `JSONDecodeError`, będący podklasą rodziny `ValueError`. */
class PythonJsonError extends Error {
  constructor(message: string, position: number) {
    super(`${message}: char ${position}`);
    this.name = "JSONDecodeError";
  }
}

/** Białe znaki dozwolone między elementami JSON w Pythonie. */
const JSON_WHITESPACE = new Set([" ", "\t", "\n", "\r"]);

/**
 * Parsuje tekst JSON zgodnie z semantyką funkcji `json.loads` w trybie ścisłym: dopuszcza wartości
 * specjalne NaN, Infinity oraz -Infinity, traktuje znaki sterujące w łańcuchach i znak BOM na
 * początku jako błąd, dla powtórzonego klucza przyjmuje ostatnią wartość, a liczbę z kropką lub
 * wykładnikiem o wartości całkowitej reprezentuje jako liczbę zmiennoprzecinkową.
 *
 * @param text Tekst dokumentu JSON.
 * @returns Odczytana wartość JSON.
 * @throws PythonJsonError, gdy tekst nie jest poprawnym dokumentem JSON.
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

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
