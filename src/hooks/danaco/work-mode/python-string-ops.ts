// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { PYTHON_SPACE_CLASS, PYTHON_WORD_CLASS } from "../python-format.ts";
import { PythonDecodeError } from "./python-io.ts";
import { PythonAttributeError, PythonKeyError, isValueErrorKind } from "./python-errors.ts";
import { PythonTypeError } from "../guards/python-os.ts";
import { PythonJsonError, isPyDict, isPyNumber, parsePythonJson, pyNumber, pyStr, pyTruthy } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";

/** Wzorzec białych znaków na początku napisu. */
const LEADING_SPACE = new RegExp(`^[${PYTHON_SPACE_CLASS}]+`, "u");

/** Odpowiednik `str.lstrip()`. */
function pythonLeftStrip(text: string): string {
  return text.replace(LEADING_SPACE, "");
}

/** Odpowiednik `str.lstrip(znaki)`. */
function pythonLeftStripChars(text: string, characters: string): string {
  let start = 0;
  while (start < text.length && characters.includes(text[start] ?? "")) start++;
  return text.slice(start);
}

/** Odpowiednik `str.split(None, 1)`: pierwszy człon i reszta po białych znakach (reszta bez początkowych białych znaków). */
function pythonSplitFirst(text: string): string[] {
  const stripped = pythonLeftStrip(text);
  if (stripped === "") return [];
  const gap = new RegExp(`[${PYTHON_SPACE_CLASS}]+`, "u").exec(stripped);
  if (!gap) return [stripped];
  const rest = stripped.slice(gap.index + gap[0].length);
  return rest === "" ? [stripped.slice(0, gap.index)] : [stripped.slice(0, gap.index), rest];
}

/** Odpowiednik `str.encode("utf-8", "replace")`: osierocone zastępniki dają znak zapytania. */
function encodeReplace(text: string): Buffer {
  return Buffer.from(text.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "?"), "utf8");
}

/** Czy znak należy do klasy `\w` Pythona. */
function isWordCharacter(character: string): boolean {
  return new RegExp(`^[${PYTHON_WORD_CLASS}]$`, "u").test(character);
}

/** Wykrywanie kodowania bajtów JSON jak `json.detect_encoding`. */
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

/** Dekoduje UTF-32 (z BOM albo z podanym porządkiem bajtów); błąd rzuca `PythonDecodeError`. */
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

/** Dekoduje bajty JSON jak `bytes.decode(detect_encoding(bytes), "surrogatepass")`. */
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

/** Odpowiednik `json.loads(bytes)`: błąd dekodowania i błąd JSON zgłaszają wyjątki podklas `ValueError`. */
function parseJsonBytes(bytes: Uint8Array): PyValue {
  return parsePythonJson(decodeJsonBytes(bytes));
}

/** Czy wyjątek odpowiada `ValueError` z `json.loads` (błąd JSON albo dekodowania). */
function isValueError(failure: unknown): boolean {
  return failure instanceof PythonJsonError || failure instanceof PythonDecodeError || isValueErrorKind(failure);
}

/** Odczyt `value or {}` z wymaganiem słownika (inaczej błąd atrybutu jak w Pythonie). */
function dictOrEmpty(value: unknown): PyDict {
  const chosen = pyTruthy(value) ? value : {};
  if (!isPyDict(chosen)) throw new PythonAttributeError("object has no attribute 'get'");
  return chosen;
}

/** Równość wartości jak `==` Pythona dla wartości JSON (bool i liczby porównywane liczbowo, słowniki bez względu na kolejność). */
function pyEquals(left: unknown, right: unknown): boolean {
  if (isPyNumber(left) && isPyNumber(right)) return pyNumber(left) === pyNumber(right);
  if (Array.isArray(left) && Array.isArray(right)) return left.length === right.length && left.every((item, index) => pyEquals(item, right[index]));
  if (isPyDict(left) && isPyDict(right)) {
    const keys = Object.keys(left);
    return keys.length === Object.keys(right).length && keys.every((key) => Object.hasOwn(right, key) && pyEquals(left[key], right[key]));
  }
  return left === right;
}

/** Odpowiednik `os.path.dirname` dla ścieżek POSIX. */
function pythonDirname(path: string): string {
  const head = path.slice(0, path.lastIndexOf("/") + 1);
  return head !== "" && head !== "/".repeat(head.length) ? head.replace(/\/+$/, "") : head;
}

/** Odpowiednik `os.path.basename` dla ścieżek POSIX. */
function pythonBasename(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** Wymaga słownika przed wywołaniem `.get`; inna wartość daje `AttributeError`, także wartość fałszywa. */
function dictStrict(value: unknown): PyDict {
  if (!isPyDict(value)) throw new PythonAttributeError("object has no attribute 'get'");
  return value;
}

/** Odczyt `value[key]` dla wartości JSON: brak klucza słownika daje `KeyError`, inny typ `TypeError`. */
function subscript(value: unknown, key: string): PyValue {
  if (!isPyDict(value)) throw new PythonTypeError("object is not subscriptable with a string key");
  if (!Object.hasOwn(value, key)) throw new PythonKeyError(key);
  return value[key] as PyValue;
}

/** Odpowiednik `repr()` dla wartości JSON. */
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

/** Odpowiednik `str()` dla wartości JSON (kontenery w postaci `repr`). */
function pyStrOf(value: PyValue | undefined): string {
  return typeof value === "string" ? value : Array.isArray(value) || isPyDict(value) ? pyRepr(value) : pyStr(value);
}

export { dictStrict, subscript, pyRepr, pyStrOf, pyEquals, pythonDirname, pythonBasename, dictOrEmpty, pythonLeftStrip, pythonLeftStripChars, pythonSplitFirst, encodeReplace, isWordCharacter, parseJsonBytes, isValueError };
