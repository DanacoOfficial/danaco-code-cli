// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/python-string-ops.
//
// Odpowiedzialność: moduł gromadzi operacje na łańcuchach znaków, ścieżkach oraz wartościach JSON
// zgodne z semantyką środowiska wykonawczego Python — przycinanie białych znaków, podział tekstu,
// kodowanie i dekodowanie, porównywanie wartości oraz ich reprezentacje tekstowe.
//
// Zależności: moduł python-format, moduł python-os (wyjątek typu) oraz moduły work-mode
// python-io, python-errors i python-value.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { PYTHON_SPACE_CLASS, PYTHON_WORD_CLASS } from "../python-format.ts";
import { PythonDecodeError } from "./python-io.ts";
import { PythonAttributeError, PythonKeyError, isValueErrorKind } from "./python-errors.ts";
import { PythonTypeError } from "../python-os.ts";
import { PythonJsonError, isPyDict, isPyNumber, parsePythonJson, pyNumber, pyStr, pyTruthy } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";

/** Stała dotyczy: wzorzec białych znaków na początku napisu. */
const LEADING_SPACE = new RegExp(`^[${PYTHON_SPACE_CLASS}]+`, "u");

/**
 * Usuwa białe znaki z początku tekstu zgodnie z semantyką metody `str.lstrip()`.
 *
 * @param text Tekst wejściowy.
 * @returns Tekst bez początkowych białych znaków.
 */
function pythonLeftStrip(text: string): string {
  return text.replace(LEADING_SPACE, "");
}

/**
 * Usuwa z początku tekstu znaki należące do zadanego zbioru zgodnie z semantyką metody
 * `str.lstrip(znaki)`.
 *
 * @param text Tekst wejściowy.
 * @param characters Zbiór znaków usuwanych z początku tekstu.
 * @returns Tekst bez początkowych znaków należących do zbioru.
 */
function pythonLeftStripChars(text: string, characters: string): string {
  let start = 0;
  while (start < text.length && characters.includes(text[start] ?? "")) start++;
  return text.slice(start);
}

/**
 * Dzieli tekst na pierwszy człon oraz resztę po białych znakach zgodnie z semantyką wywołania
 * `str.split(None, 1)`; reszta pozbawiona jest początkowych białych znaków.
 *
 * @param text Tekst wejściowy.
 * @returns Tablica pusta dla tekstu złożonego z białych znaków, tablica jednoelementowa, gdy brak
 *   Funkcja dotyczy: drugiego członu, albo tablica dwuelementowa z pierwszym członem i resztą.
 */
function pythonSplitFirst(text: string): string[] {
  const stripped = pythonLeftStrip(text);
  if (stripped === "") return [];
  const gap = new RegExp(`[${PYTHON_SPACE_CLASS}]+`, "u").exec(stripped);
  if (!gap) return [stripped];
  const rest = stripped.slice(gap.index + gap[0].length);
  return rest === "" ? [stripped.slice(0, gap.index)] : [stripped.slice(0, gap.index), rest];
}

/**
 * Koduje tekst jako UTF-8 zgodnie z semantyką `str.encode("utf-8", "replace")`, zastępując
 * osierocone zastępniki znakiem zapytania.
 *
 * @param text Tekst wejściowy.
 * @returns Bufor bajtów zakodowanego tekstu.
 */
function encodeReplace(text: string): Buffer {
  return Buffer.from(text.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "?"), "utf8");
}

/**
 * Rozstrzyga, czy znak należy do klasy znaków słowa zgodnie z semantyką klasy `\w` środowiska
 * wykonawczego Python.
 *
 * @param character Pojedynczy znak.
 * @returns Wartość prawda, gdy znak należy do klasy znaków słowa.
 */
function isWordCharacter(character: string): boolean {
  return new RegExp(`^[${PYTHON_WORD_CLASS}]$`, "u").test(character);
}

/**
 * Wykrywa kodowanie bajtów dokumentu JSON zgodnie z semantyką funkcji `json.detect_encoding`.
 *
 * @param bytes Bajty dokumentu JSON.
 * @returns Nazwa wykrytego kodowania.
 */
function detectEncoding(bytes: Uint8Array): string {
  const starts = (...prefix: number[]): boolean => prefix.every((value, index) => bytes[index] === value);
  if (starts(0xff, 0xfe, 0, 0) || starts(0, 0, 0xfe, 0xff)) return "utf-32";
  if (starts(0xff, 0xfe) || starts(0xfe, 0xff)) return "utf-16";
  if (starts(0xef, 0xbb, 0xbf)) return "utf-8-sig";
  if (bytes.length >= 4) {
    if (!bytes[0]) return bytes[1] ? "utf-16-be" : "utf-32-be";
    if (!bytes[1]) return bytes[2] || bytes[3] ? "utf-16-le" : "utf-32-le";
  } else if (bytes.length === 2) {
    if (!bytes[0]) return "utf-16-be";
    if (!bytes[1]) return "utf-16-le";
  }
  return "utf-8";
}

/**
 * Dekoduje bajty zapisane w kodowaniu UTF-32 w zadanej kolejności bajtów.
 *
 * @param bytes Bajty do zdekodowania.
 * @param order Kolejność bajtów: wielki koniec, mały koniec albo wynikająca ze znacznika BOM.
 * @returns Zdekodowany tekst.
 * @throws PythonDecodeError, gdy dane są uręte albo zawierają punkt kodowy spoza zakresu.
 */
function decodeUtf32(bytes: Uint8Array, order: "be" | "le" | "bom"): string {
  let little = order === "le";
  let offset = 0;
  if (order === "bom") {
    little = bytes[0] === 0xff;
    offset = 4;
  }
  if ((bytes.length - offset) % 4 !== 0) throw new PythonDecodeError("'utf-32' codec can't decode bytes: truncated data");
  let text = "";
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let index = offset; index < bytes.length; index += 4) {
    const code = view.getUint32(index, little);
    if (code > 0x10ffff) throw new PythonDecodeError("'utf-32' codec can't decode bytes: code point not in range(0x110000)");
    text += String.fromCodePoint(code);
  }
  return text;
}

/**
 * Dekoduje bajty dokumentu JSON na tekst, wybierając kodowanie na podstawie wykrycia.
 *
 * @param bytes Bajty dokumentu JSON.
 * @returns Zdekodowany tekst dokumentu.
 * @throws PythonDecodeError, gdy bajtów nie da się zdekodować w wykrytym kodowaniu.
 */
function decodeJsonBytes(bytes: Uint8Array): string {
  const encoding = detectEncoding(bytes);
  try {
    if (encoding === "utf-8") return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    if (encoding === "utf-8-sig") return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (encoding === "utf-16-le") return new TextDecoder("utf-16le", { fatal: true, ignoreBOM: true }).decode(bytes);
    if (encoding === "utf-16-be") return new TextDecoder("utf-16be", { fatal: true, ignoreBOM: true }).decode(bytes);
    if (encoding === "utf-16") return new TextDecoder(bytes[0] === 0xff ? "utf-16le" : "utf-16be", { fatal: true }).decode(bytes);
    return decodeUtf32(bytes, encoding === "utf-32" ? "bom" : encoding === "utf-32-be" ? "be" : "le");
  } catch (failure) {
    if (failure instanceof PythonDecodeError) throw failure;
    throw new PythonDecodeError(`'${encoding}' codec can't decode bytes`);
  }
}

/**
 * Parsuje bajty dokumentu JSON zgodnie z semantyką funkcji `json.loads` przyjmującej bajty.
 *
 * @param bytes Bajty dokumentu JSON.
 * @returns Odczytana wartość JSON.
 * @throws Wyjątek rodziny `ValueError` przy błędzie dekodowania albo błędzie składni JSON.
 */
function parseJsonBytes(bytes: Uint8Array): PyValue {
  return parsePythonJson(decodeJsonBytes(bytes));
}

/**
 * Rozstrzyga, czy wyjątek należy do rodziny `ValueError` zgłaszanej podczas parsowania JSON.
 *
 * @param failure Dowolna wartość przechwycona w bloku obsługi wyjątku.
 * @returns Wartość prawda, gdy wyjątek jest błędem JSON, błędem dekodowania albo innym wyjątkiem rodziny `ValueError`.
 */
function isValueError(failure: unknown): boolean {
  return failure instanceof PythonJsonError || failure instanceof PythonDecodeError || isValueErrorKind(failure);
}

/**
 * Zwraca wartość jako słownik, traktując wartość fałszywą jak pusty słownik.
 *
 * @param value Wartość poddawana sprawdzeniu.
 * @returns Słownik; dla wartości fałszywej słownik pusty.
 * @throws PythonAttributeError, gdy wartość prawdziwa nie jest słownikiem.
 */
function dictOrEmpty(value: unknown): PyDict {
  const chosen = pyTruthy(value) ? value : {};
  if (!isPyDict(chosen)) throw new PythonAttributeError("object has no attribute 'get'");
  return chosen;
}

/**
 * Porównuje dwie wartości JSON zgodnie z semantyką operatora równości środowiska wykonawczego
 * Python: wartości logiczne i liczby porównywane są liczbowo, a słowniki niezależnie od kolejności
 * kluczy.
 *
 * @param left Pierwsza porównywana wartość.
 * @param right Druga porównywana wartość.
 * @returns Wartość prawda, gdy wartości są równe.
 */
function pyEquals(left: unknown, right: unknown): boolean {
  if (isPyNumber(left) && isPyNumber(right)) return pyNumber(left) === pyNumber(right);
  if (Array.isArray(left) && Array.isArray(right)) return left.length === right.length && left.every((item, index) => pyEquals(item, right[index]));
  if (isPyDict(left) && isPyDict(right)) {
    const keys = Object.keys(left);
    return keys.length === Object.keys(right).length && keys.every((key) => Object.hasOwn(right, key) && pyEquals(left[key], right[key]));
  }
  return left === right;
}

/**
 * Wyznacza część katalogową ścieżki zgodnie z semantyką funkcji `os.path.dirname` dla ścieżek POSIX.
 *
 * @param path Ścieżka wejściowa.
 * @returns Część katalogowa ścieżki.
 */
function pythonDirname(path: string): string {
  const head = path.slice(0, path.lastIndexOf("/") + 1);
  return head !== "" && head !== "/".repeat(head.length) ? head.replace(/\/+$/, "") : head;
}

/**
 * Wyznacza nazwę końcowego składnika ścieżki zgodnie z semantyką funkcji `os.path.basename` dla
 * ścieżek POSIX.
 *
 * @param path Ścieżka wejściowa.
 * @returns Nazwa końcowego składnika ścieżki.
 */
function pythonBasename(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/**
 * Zwraca wartość jako słownik, wymagając, by wartość była słownikiem.
 *
 * @param value Wartość poddawana sprawdzeniu.
 * @returns Wartość jako słownik.
 * @throws PythonAttributeError, gdy wartość nie jest słownikiem, włącznie z wartością fałszywą.
 */
function dictStrict(value: unknown): PyDict {
  if (!isPyDict(value)) throw new PythonAttributeError("object has no attribute 'get'");
  return value;
}

/**
 * Odczytuje wartość pola słownika zgodnie z semantyką indeksowania `value[key]`.
 *
 * @param value Wartość indeksowana, oczekiwany słownik.
 * @param key Klucz odczytywanego pola.
 * @returns Wartość pola o zadanym kluczu.
 * @throws PythonTypeError, gdy wartość nie jest słownikiem; PythonKeyError, gdy klucza brak.
 */
function subscript(value: unknown, key: string): PyValue {
  if (!isPyDict(value)) throw new PythonTypeError("object is not subscriptable with a string key");
  if (!Object.hasOwn(value, key)) throw new PythonKeyError(key);
  return value[key] as PyValue;
}

/**
 * Składa reprezentację tekstową wartości JSON zgodnie z semantyką funkcji `repr()`.
 *
 * @param value Wartość JSON albo wartość pusta.
 * @returns Reprezentacja tekstowa wartości.
 */
function pyRepr(value: PyValue | undefined): string {
  if (typeof value === "string") {
    const quote = value.includes("'") && !value.includes('"') ? '"' : "'";
    let body = "";
    for (const char of value) {
      const code = char.codePointAt(0) as number;
      if (char === "\\") body += "\\\\";
      else if (char === quote) body += "\\" + char;
      else if (char === "\n") body += "\\n";
      else if (char === "\r") body += "\\r";
      else if (char === "\t") body += "\\t";
      else if (char !== " " && /[\p{C}\p{Z}]/u.test(char)) {
        body += code < 0x100 ? "\\x" + code.toString(16).padStart(2, "0") : code < 0x10000 ? "\\u" + code.toString(16).padStart(4, "0") : "\\U" + code.toString(16).padStart(8, "0");
      } else body += char;
    }
    return quote + body + quote;
  }
  if (Array.isArray(value)) return "[" + value.map((item) => pyRepr(item)).join(", ") + "]";
  if (isPyDict(value)) return "{" + Object.entries(value).map(([key, item]) => `${pyRepr(key)}: ${pyRepr(item)}`).join(", ") + "}";
  return pyStr(value);
}

/**
 * Składa reprezentację tekstową wartości JSON zgodnie z semantyką funkcji `str()`; kontenery
 * zapisywane są w postaci reprezentacji `repr`.
 *
 * @param value Wartość JSON albo wartość pusta.
 * @returns Reprezentacja tekstowa wartości.
 */
function pyStrOf(value: PyValue | undefined): string {
  return typeof value === "string" ? value : Array.isArray(value) || isPyDict(value) ? pyRepr(value) : pyStr(value);
}

export { dictStrict, subscript, pyRepr, pyStrOf, pyEquals, pythonDirname, pythonBasename, dictOrEmpty, pythonLeftStrip, pythonLeftStripChars, pythonSplitFirst, encodeReplace, isWordCharacter, parseJsonBytes, isValueError };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
