// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł zachowań Pythona dla bram programów, wzorców i studia. Odpowiada za wyjątki o nazwach
// Pythona, str() i repr(), dostęp `dict.get`, iterację, zbiory z haszowaniem, sortowanie, wycinki
// po punktach kodowych, ścieżki `posixpath`, `fnmatch`, `glob` z jednym poziomem oraz odczyt
// plików.

import { lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import { compareCodePoints } from "../../../shared/python-json.ts";
import { pythonRepr } from "../hook-run.ts";
import { PYTHON_SPACE_CLASS } from "../python-format.ts";
import { normalizePath } from "../python-path.ts";
import { PythonFloat, parsePythonJson, pyTruthy } from "../work-mode/python-value.ts";
import type { PyValue } from "../work-mode/python-value.ts";

// --- Wyjątki o nazwach Pythona ---
/** Błąd odpowiadający wyjątkowi TypeError Pythona. */
class PyTypeError extends Error {
  /** Tworzy błąd z opisem w brzmieniu Pythona. */
  constructor(message: string) {
    super(message);
    this.name = "TypeError";
  }
}

/** Błąd odpowiadający wyjątkowi AttributeError Pythona. */
class PyAttributeError extends Error {
  /** Tworzy błąd z opisem w brzmieniu Pythona. */
  constructor(message: string) {
    super(message);
    this.name = "AttributeError";
  }
}

/** Błąd odpowiadający wyjątkowi ValueError Pythona (także UnicodeDecodeError). */
class PyValueError extends Error {
  /** Tworzy błąd z opisem i nazwą wyjątku Pythona. */
  constructor(message: string, name = "ValueError") {
    super(message);
    this.name = name;
  }
}

// --- Typy, str() i repr() ---
/** Słownik Pythona odczytany z JSON. */
type PyObject = Record<string, unknown>;

/** Sprawdza, czy wartość jest słownikiem Pythona (obiekt JSON). */
function isDict(value: unknown): value is PyObject {
  return typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof PythonFloat)
    && !(value instanceof PySet);
}

/** Zwraca nazwę typu wartości tak, jak podaje ją Python w komunikatach wyjątków. */
function pyTypeName(value: unknown): string {
  if (value === null || value === undefined) return "NoneType";
  if (typeof value === "boolean") return "bool";
  if (value instanceof PythonFloat) return "float";
  if (typeof value === "number") return Number.isInteger(value) ? "int" : "float";
  if (typeof value === "string") return "str";
  if (Array.isArray(value)) return "list";
  if (value instanceof PySet) return "set";
  return "dict";
}

/** Zapis liczby zmiennoprzecinkowej jak repr() Pythona. */
function floatText(value: number): string {
  if (Number.isNaN(value)) return "nan";
  if (!Number.isFinite(value)) return value > 0 ? "inf" : "-inf";
  const magnitude = Math.abs(value);
  if (magnitude !== 0 && (magnitude >= 1e16 || magnitude < 1e-4)) {
    const [mantissa = "0", exponent = "0"] = value.toExponential().split("e");
    const power = Number(exponent);
    return mantissa + "e" + (power < 0 ? "-" : "+") + String(Math.abs(power)).padStart(2, "0");
  }
  if (Number.isInteger(value)) return (Object.is(value, -0) ? "-" : "") + String(Math.abs(value)) + ".0";
  return String(value);
}

/** Tekst wartości jak repr() Pythona: napisy w apostrofach, listy, słowniki i zbiory. */
function pyRepr(value: unknown): string {
  if (typeof value === "string") return pythonRepr(value);
  if (Array.isArray(value)) return "[" + value.map((item) => pyRepr(item)).join(", ") + "]";
  if (value instanceof PySet) return value.size === 0 ? "set()" : "{" + value.values().map(pyRepr).join(", ") + "}";
  if (isDict(value)) {
    return "{" + Object.entries(value).map(([key, item]) => pythonRepr(key) + ": " + pyRepr(item)).join(", ") + "}";
  }
  return pyStr(value);
}

/** Tekst wartości jak str() Pythona. */
function pyStr(value: unknown): string {
  if (value === null || value === undefined) return "None";
  if (value === true) return "True";
  if (value === false) return "False";
  if (value instanceof PythonFloat) return floatText(value.value);
  if (typeof value === "number") return Number.isInteger(value) ? String(value) : floatText(value);
  if (typeof value === "string") return value;
  return pyRepr(value);
}

/** Wartość liczbowa liczby Pythona albo undefined dla wartości innego typu. */
function numericValue(value: unknown): number | undefined {
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value instanceof PythonFloat) return value.value;
  if (typeof value === "number") return value;
  return undefined;
}

// --- Dostęp do słownika i iteracja ---
/** Wynik `obiekt.get(klucz, domyślnie)`; wartość inna niż słownik daje AttributeError. */
function pyGet(container: unknown, key: unknown, fallback: unknown = null): unknown {
  if (!isDict(container)) throw new PyAttributeError(`'${pyTypeName(container)}' object has no attribute 'get'`);
  if (typeof key !== "string") {
    hashKey(key);
    return fallback;
  }
  return Object.hasOwn(container, key) ? container[key] : fallback;
}

/** Wynik `obiekt[klucz]` słownika; brak klucza daje KeyError, inny typ TypeError. */
function pyIndex(container: unknown, key: unknown): unknown {
  if (isDict(container)) {
    if (typeof key === "string" && Object.hasOwn(container, key)) return container[key];
    hashKey(key);
    throw new PyValueError(pyRepr(key), "KeyError");
  }
  if (Array.isArray(container)) {
    throw new PyTypeError(`list indices must be integers or slices, not ${pyTypeName(key)}`);
  }
  if (typeof container === "string") {
    throw new PyTypeError(`string indices must be integers, not '${pyTypeName(key)}'`);
  }
  throw new PyTypeError(`'${pyTypeName(container)}' object is not subscriptable`);
}

/** Elementy wartości przy iteracji Pythona: znaki napisu, elementy listy, klucze słownika. */
function pyIter(value: unknown): unknown[] {
  if (typeof value === "string") return Array.from(value);
  if (Array.isArray(value)) return [...value];
  if (value instanceof PySet) return value.values();
  if (isDict(value)) return Object.keys(value);
  throw new PyTypeError(`'${pyTypeName(value)}' object is not iterable`);
}

// --- Haszowanie, równość i zbiory ---
/** Klucz haszowania wartości: równe wartości Pythona (1, 1.0, True) mają ten sam klucz. */
function hashKey(value: unknown): string {
  if (typeof value === "string") return "s" + value;
  if (value === null || value === undefined) return "N";
  const number = numericValue(value);
  if (number !== undefined) return "n" + String(number === 0 ? 0 : number);
  throw new PyTypeError(`unhashable type: '${pyTypeName(value)}'`);
}

/** Równość wartości jak operator == Pythona. */
function pyEquals(left: unknown, right: unknown): boolean {
  const leftNumber = numericValue(left);
  const rightNumber = numericValue(right);
  if (leftNumber !== undefined || rightNumber !== undefined) return leftNumber === rightNumber;
  if (typeof left === "string" || typeof right === "string") return left === right;
  if ((left === null || left === undefined) && (right === null || right === undefined)) return true;
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((item, index) => pyEquals(item, right[index]));
  }
  if (isDict(left) && isDict(right)) {
    const keys = Object.keys(left);
    return keys.length === Object.keys(right).length
      && keys.every((key) => Object.hasOwn(right, key) && pyEquals(left[key], right[key]));
  }
  return false;
}

/** Zbiór Pythona: elementy haszowane jak w Pythonie, kolejność wstawiania zachowana. */
class PySet {
  readonly #items = new Map<string, unknown>();

  /** Tworzy zbiór z podanych elementów; element niehaszowalny daje TypeError. */
  constructor(items: Iterable<unknown> = []) {
    for (const item of items) this.add(item);
  }

  /** Liczba elementów zbioru. */
  get size(): number {
    return this.#items.size;
  }

  /** Dodaje element, gdy równego jeszcze nie ma. */
  add(item: unknown): void {
    const key = hashKey(item);
    if (!this.#items.has(key)) this.#items.set(key, item);
  }

  /** Sprawdza obecność elementu; element niehaszowalny daje TypeError. */
  has(item: unknown): boolean {
    return this.#items.has(hashKey(item));
  }

  /** Elementy zbioru w kolejności wstawiania. */
  values(): unknown[] {
    return [...this.#items.values()];
  }

  /** Część wspólna z innym zbiorem. */
  intersection(other: PySet): PySet {
    return new PySet(this.values().filter((item) => other.has(item)));
  }

  /** Różnica z innym zbiorem. */
  difference(other: PySet): PySet {
    return new PySet(this.values().filter((item) => !other.has(item)));
  }
}

/** Wynik operatora `in` Pythona dla słownika, listy, napisu i zbioru. */
function pyIn(needle: unknown, container: unknown): boolean {
  if (container instanceof PySet) return container.has(needle);
  if (isDict(container)) {
    hashKey(needle);
    return typeof needle === "string" && Object.hasOwn(container, needle);
  }
  if (Array.isArray(container)) return container.some((item) => pyEquals(needle, item));
  if (typeof container === "string") {
    if (typeof needle !== "string") {
      throw new PyTypeError(`'in <string>' requires string as left operand, not ${pyTypeName(needle)}`);
    }
    return container.includes(needle);
  }
  throw new PyTypeError(`argument of type '${pyTypeName(container)}' is not a container or iterable`);
}

/** Porównanie dwóch wartości przy sortowaniu Pythona; typy nieporównywalne dają TypeError. */
function pyCompare(left: unknown, right: unknown): number {
  if (typeof left === "string" && typeof right === "string") return compareCodePoints(left, right);
  const leftNumber = numericValue(left);
  const rightNumber = numericValue(right);
  if (leftNumber !== undefined && rightNumber !== undefined) {
    return leftNumber < rightNumber ? -1 : leftNumber > rightNumber ? 1 : 0;
  }
  throw new PyTypeError(
    `'<' not supported between instances of '${pyTypeName(right)}' and '${pyTypeName(left)}'`,
  );
}

/** Porównanie napisów po punktach kodowych (kolejność sorted() Pythona). */
function compareText(left: string, right: string): number {
  return compareCodePoints(left, right);
}

/** Wynik sorted() Pythona dla napisów i liczb. */
function pySorted(items: Iterable<unknown>): unknown[] {
  return [...items].sort(pyCompare);
}

// --- Napisy po punktach kodowych ---
/** Wycinek napisu po punktach kodowych jak `tekst[start:koniec]` Pythona. */
function codePointSlice(text: string, start: number, end?: number): string {
  return Array.from(text).slice(start, end).join("");
}

/** Liczba punktów kodowych napisu jak len() Pythona. */
function codePointLength(text: string): number {
  return Array.from(text).length;
}

/** Klasa znaków białych Pythona jako fragment wyrażenia regularnego. */
const SPACE = "[" + PYTHON_SPACE_CLASS + "]";

/** Klasa znaków innych niż białe (`\S` Pythona) jako fragment wyrażenia regularnego. */
const NON_SPACE = "[^" + PYTHON_SPACE_CLASS + "]";

// --- Ścieżki posixpath ---
/** Ostatni człon ścieżki jak os.path.basename. */
function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** Katalog ścieżki jak os.path.dirname. */
function dirName(path: string): string {
  const head = path.slice(0, path.lastIndexOf("/") + 1);
  return head && head !== "/".repeat(head.length) ? head.replace(/\/+$/, "") : head;
}

/** Podział na rdzeń i rozszerzenie jak os.path.splitext. */
function splitExtension(path: string): [string, string] {
  const slash = path.lastIndexOf("/");
  const dot = path.lastIndexOf(".");
  if (dot > slash) {
    let index = slash + 1;
    while (index < dot && path[index] === ".") index++;
    if (index < dot) return [path.slice(0, dot), path.slice(dot)];
  }
  return [path, ""];
}

/** Łączenie członów jak os.path.join: człon bezwzględny zaczyna ścieżkę od nowa. */
function joinPaths(base: string, ...parts: string[]): string {
  let result = base;
  for (const part of parts) {
    if (part.startsWith("/")) result = part;
    else if (result === "" || result.endsWith("/")) result += part;
    else result += "/" + part;
  }
  return result;
}

/** Ścieżka bezwzględna jak os.path.abspath względem podanego katalogu roboczego. */
function absolutePath(path: string, workingDirectory: string): string {
  return normalizePath(path.startsWith("/") ? path : joinPaths(workingDirectory, path));
}

// --- fnmatch ---
/** Wyrażenie regularne wzorca `fnmatch.translate` (bez rozróżnienia ścieżek, POSIX). */
function translatePattern(pattern: string): string {
  const characters = Array.from(pattern);
  let result = "";
  let index = 0;
  while (index < characters.length) {
    const character = characters[index] as string;
    index++;
    if (character === "*") {
      while (index < characters.length && characters[index] === "*") index++;
      result += "[\\s\\S]*";
    } else if (character === "?") {
      result += "[\\s\\S]";
    } else if (character === "[") {
      let end = index;
      if (end < characters.length && characters[end] === "!") end++;
      if (end < characters.length && characters[end] === "]") end++;
      while (end < characters.length && characters[end] !== "]") end++;
      if (end >= characters.length) {
        result += "\\[";
        continue;
      }
      result += bracketClass(characters, index, end);
      index = end + 1;
    } else {
      result += escapeCharacter(character);
    }
  }
  return "^(?:" + result + ")$";
}

/** Klasa znaków `[...]` wzorca fnmatch z zakresami jak w Pythonie. */
function bracketClass(characters: string[], start: number, end: number): string {
  let stuff: string;
  const inside = characters.slice(start, end).join("");
  if (!inside.includes("-")) {
    stuff = inside.replaceAll("\\", "\\\\");
  } else {
    const chunks: string[] = [];
    let begin = start;
    let index = characters[start] === "!" ? start + 2 : start + 1;
    for (;;) {
      let found = -1;
      for (let position = index; position < end; position++) {
        if (characters[position] === "-") {
          found = position;
          break;
        }
      }
      if (found < 0) break;
      chunks.push(characters.slice(begin, found).join(""));
      begin = found + 1;
      index = found + 3;
    }
    const chunk = characters.slice(begin, end).join("");
    if (chunk) chunks.push(chunk);
    else chunks[chunks.length - 1] += "-";
    for (let position = chunks.length - 1; position > 0; position--) {
      const previous = chunks[position - 1] as string;
      const current = chunks[position] as string;
      if (compareCodePoints(previous.slice(-1), Array.from(current)[0] ?? "") > 0) {
        chunks[position - 1] = previous.slice(0, -1) + current.slice(1);
        chunks.splice(position, 1);
      }
    }
    stuff = chunks.map((part) => part.replaceAll("\\", "\\\\").replaceAll("-", "\\-")).join("-");
  }
  if (!stuff) return "(?!)";
  if (stuff === "!") return "[\\s\\S]";
  stuff = stuff.replace(/([[\]])/g, "\\$1");
  if (stuff.startsWith("!")) stuff = "^" + stuff.slice(1);
  else if (stuff.startsWith("^")) stuff = "\\" + stuff;
  return "[" + stuff + "]";
}

/** Znak wzorca jako dosłowny znak wyrażenia regularnego. */
function escapeCharacter(character: string): string {
  return /[\\^$.*+?()[\]{}|/]/.test(character) ? "\\" + character : character;
}

/** Sprawdza nazwę wzorcem jak fnmatch.fnmatch (POSIX: z rozróżnieniem wielkości liter). */
function fnmatch(name: string, pattern: string): boolean {
  try {
    return new RegExp(translatePattern(pattern), "u").test(name);
  } catch {
    return false;
  }
}

// --- Pliki i katalogi ---
/** Sprawdza, czy ścieżka wskazuje zwykły plik (os.path.isfile). */
function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Sprawdza, czy ścieżka wskazuje katalog (os.path.isdir). */
function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Nazwy wpisów katalogu w kolejności systemu plików (os.listdir). */
function listDirectory(path: string): string[] {
  return readdirSync(path);
}

/**
 * Pliki katalogu pasujące do wzorca jak glob.glob(katalog/wzorzec): bez nazw z kropką na początku.
 */
function globDirectory(directory: string, pattern: string): string[] {
  let names: string[];
  try {
    names = readdirSync(directory || ".");
  } catch {
    return [];
  }
  const hidden = pattern.startsWith(".");
  return names
    .filter((name) => (hidden || !name.startsWith(".")) && fnmatch(name, pattern))
    .map((name) => joinPaths(directory, name));
}

/** Sprawdza, czy napis zawiera znaki wzorca glob (`*`, `?`, `[`). */
function hasMagic(text: string): boolean {
  return /[*?[]/.test(text);
}

/** Podział ścieżki na katalog i ostatni człon jak os.path.split. */
function splitPath(path: string): [string, string] {
  const index = path.lastIndexOf("/") + 1;
  let head = path.slice(0, index);
  if (head && head !== "/".repeat(head.length)) head = head.replace(/\/+$/, "");
  return [head, path.slice(index)];
}

/** Sprawdza istnienie ścieżki bez podążania za dowiązaniem jak os.path.lexists. */
function pathLexists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Nazwy w katalogu pasujące do wzorca jak glob._glob1 (bez nazw ukrytych, chyba że wzorzec jest
 * ukryty).
 */
function globNames(directory: string, pattern: string, directoriesOnly: boolean): string[] {
  let names: string[];
  try {
    names = readdirSync(directory || ".");
  } catch {
    return [];
  }
  if (directoriesOnly) names = names.filter((name) => isDirectory(joinPaths(directory || ".", name)));
  if (!pattern.startsWith(".")) names = names.filter((name) => !name.startsWith("."));
  return names.filter((name) => fnmatch(name, pattern));
}

/**
 * Ścieżki pasujące do wzorca z wieloma członami jak glob.glob (bez `**`), w kolejności katalogów.
 */
function globPattern(pattern: string, directoriesOnly = false): string[] {
  const [directory, base] = splitPath(pattern);
  if (!hasMagic(pattern)) {
    if (base) return (directoriesOnly ? isDirectory(pattern) : pathLexists(pattern)) ? [pattern] : [];
    return isDirectory(directory) ? [pattern] : [];
  }
  if (!directory) return globNames("", base, directoriesOnly);
  const directories = directory !== pattern && hasMagic(directory) ? globPattern(directory, true) : [directory];
  const result: string[] = [];
  for (const parent of directories) {
    if (hasMagic(base)) {
      for (const name of globNames(parent, base, directoriesOnly)) result.push(joinPaths(parent, name));
    } else {
      const candidate = joinPaths(parent, base);
      const exists = base ? (directoriesOnly ? isDirectory(candidate) : pathLexists(candidate)) : isDirectory(parent);
      if (exists) result.push(joinPaths(parent, base));
    }
  }
  return result;
}

/** Treść pliku UTF-8 jak open(…, encoding="utf-8").read(): błędny zapis daje UnicodeDecodeError. */
function readText(path: string): string {
  const bytes = readFileSync(path);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new PyValueError("'utf-8' codec can't decode bytes", "UnicodeDecodeError");
  }
  return text.replace(/\r\n?/g, "\n");
}

/** Treść pliku UTF-8 ze zastąpieniem błędnych bajtów (errors="replace"). */
function readTextReplacing(path: string): string {
  return new TextDecoder("utf-8", { ignoreBOM: true }).decode(readFileSync(path)).replace(/\r\n?/g, "\n");
}

/** Wartość pliku JSON jak json.load(open(…, encoding="utf-8")). */
function loadJson(path: string): PyValue {
  return parsePythonJson(readText(path));
}

/**
 * Wartość tekstu JSON zdarzenia jak json.load(sys.stdin); wartość już odczytana zostaje bez zmian.
 */
function eventValue(event: unknown): unknown {
  return typeof event === "string" ? parsePythonJson(event) : event;
}

/** Sprawdza, czy błąd jest błędem systemu plików (OSError Pythona). */
function isOsError(error: unknown): boolean {
  return error instanceof Error && typeof (error as NodeJS.ErrnoException).code === "string";
}

/** Sprawdza, czy błąd jest błędem wartości (ValueError Pythona, w tym JSONDecodeError). */
function isValueError(error: unknown): boolean {
  return error instanceof PyValueError || (error instanceof Error && error.name === "JSONDecodeError");
}

export {
  PyTypeError,
  PyAttributeError,
  PyValueError,
  PySet,
  SPACE,
  NON_SPACE,
  isDict,
  pyTypeName,
  pyRepr,
  pyStr,
  pyTruthy,
  pyGet,
  pyIndex,
  pyIter,
  hashKey,
  pyEquals,
  pyIn,
  pySorted,
  compareText,
  codePointSlice,
  codePointLength,
  baseName,
  dirName,
  splitExtension,
  joinPaths,
  absolutePath,
  translatePattern,
  fnmatch,
  isFile,
  isDirectory,
  listDirectory,
  globDirectory,
  globPattern,
  readText,
  readTextReplacing,
  loadJson,
  eventValue,
  isOsError,
  isValueError,
};
export type { PyObject };
