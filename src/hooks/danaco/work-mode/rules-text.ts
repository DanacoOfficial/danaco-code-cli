// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/rules-text.
//
// Odpowiedzialność: moduł dostarcza operacje tekstowe i plikowe wykorzystywane przez reguły trybu
// pracy, zgodne z semantyką środowiska wykonawczego Python — przycinanie znaków, podział tekstu,
// odczyt liczb zmiennoprzecinkowych, formatowanie z ustaloną liczbą miejsc po przecinku oraz
// rozwijanie wzorców ścieżek.
//
// Zależności: biblioteka standardowa node:fs oraz moduły gate/python (dopasowanie wzorców nazw) i
// python-format (przycinanie białych znaków).
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { lstatSync, readdirSync, statSync } from "node:fs";
import { fnmatch } from "../gate/python.ts";
import { pythonStrip } from "../python-format.ts";

/**
 * Usuwa z początku tekstu znaki należące do zadanego zbioru zgodnie z semantyką metody
 * `str.lstrip(znaki)`.
 *
 * @param text Tekst wejściowy.
 * @param characters Zbiór znaków usuwanych z początku tekstu.
 * @returns Tekst bez początkowych znaków należących do zbioru.
 */
function leftStripChars(text: string, characters: string): string {
  let start = 0;
  while (start < text.length && characters.includes(text[start] ?? "")) start++;
  return text.slice(start);
}

/**
 * Zwraca ostatni człon tekstu po podziale względem separatora zgodnie z semantyką wyrażenia
 * `tekst.rsplit(separator, 1)[-1]`.
 *
 * @param text Tekst wejściowy.
 * @param separator Separator podziału.
 * @returns Ostatni człon tekstu; cały tekst, gdy separatora brak.
 */
function lastSegment(text: string, separator: string): string {
  const index = text.lastIndexOf(separator);
  return index < 0 ? text : text.slice(index + separator.length);
}

const FLOAT_DECIMAL = /^[+-]?(?:\d+(?:_\d+)*(?:\.(?:\d+(?:_\d+)*)?)?|\.\d+(?:_\d+)*)(?:[eE][+-]?\d+(?:_\d+)*)?$/;
const FLOAT_SPECIAL = /^[+-]?(?:inf|infinity|nan)$/i;

/**
 * Odczytuje liczbę zmiennoprzecinkową z tekstu zgodnie z semantyką funkcji `float()`.
 *
 * @param text Tekst reprezentujący liczbę zmiennoprzecinkową.
 * @returns Odczytana liczba zmiennoprzecinkowa albo wartość null, gdy tekst nie jest poprawną liczbą.
 */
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

/**
 * Rozkłada liczbę zmiennoprzecinkową na całkowitą mantysę i wykładnik dwójkowy, dla których
 * wartość równa się iloczynowi mantysy oraz dwójki podniesionej do wykładnika.
 *
 * @param value Rozkładana liczba.
 * @returns Struktura z całkowitą mantysą oraz wykładnikiem dwójkowym.
 */
function decompose(value: number): { mantissa: bigint; exponent: number } {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value);
  const bits = view.getBigUint64(0);
  const exponentBits = Number((bits >> 52n) & 0x7ffn);
  const fraction = bits & 0xfffffffffffffn;
  if (exponentBits === 0) return { mantissa: fraction, exponent: -1074 };
  return { mantissa: fraction | (1n << 52n), exponent: exponentBits - 1075 };
}

/**
 * Formatuje liczbę z ustaloną liczbą miejsc po przecinku zgodnie z semantyką formatowania
 * `format(x, ".Nf")`; zaokrąglenie jest dokładne, a remis rozstrzygany na korzyść liczby parzystej.
 *
 * @param value Formatowana liczba.
 * @param digits Liczba miejsc po przecinku.
 * @returns Tekstowa reprezentacja liczby; wartości specjalne zapisywane są jako nan, inf albo -inf.
 */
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

/**
 * Rozstrzyga, czy człon wzorca zawiera znaki specjalne dopasowania.
 *
 * @param part Człon wzorca ścieżki.
 * @returns Wartość prawda, gdy człon zawiera znak specjalny dopasowania.
 */
function hasMagic(part: string): boolean {
  return /[*?[]/.test(part);
}

/**
 * Odczytuje nazwy wpisów katalogu.
 *
 * @param directory Ścieżka katalogu.
 * @returns Tablica nazw wpisów katalogu; tablica pusta przy błędzie odczytu.
 */
function entryNames(directory: string): string[] {
  try {
    return readdirSync(directory === "" ? "." : directory);
  } catch {
    return [];
  }
}

/**
 * Rozstrzyga, czy wskazana ścieżka jest katalogiem, podążając za dowiązaniami symbolicznymi.
 *
 * @param path Ścieżka poddawana sprawdzeniu.
 * @returns Wartość prawda, gdy ścieżka wskazuje katalog; przy błędzie odczytu wartość fałsz.
 */
function directoryExists(path: string): boolean {
  try {
    return statSync(path === "" ? "." : path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Rozstrzyga, czy wpis o wskazanej ścieżce istnieje, bez podążania za dowiązaniami symbolicznymi.
 *
 * @param path Ścieżka poddawana sprawdzeniu.
 * @returns Wartość prawda, gdy wpis istnieje; przy błędzie odczytu wartość fałsz.
 */
function entryExists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Łączy ścieżkę katalogu z nazwą wpisu.
 *
 * @param directory Ścieżka katalogu.
 * @param name Nazwa wpisu.
 * @returns Złożona ścieżka wpisu.
 */
function joinName(directory: string, name: string): string {
  if (directory === "") return name;
  return directory.endsWith("/") ? directory + name : directory + "/" + name;
}

/**
 * Wyznacza katalog oraz wszystkie jego podkatalogi, pomijając wpisy ukryte.
 *
 * @param directory Ścieżka katalogu bazowego.
 * @param includeSelf Znacznik włączenia katalogu bazowego do wyniku.
 * @returns Tablica ścieżek katalogu bazowego oraz jego podkatalogów.
 */
function recursiveDirectories(directory: string, includeSelf: boolean): string[] {
  const result: string[] = includeSelf ? [directory] : [];
  for (const name of entryNames(directory).sort()) {
    if (name.startsWith(".")) continue;
    const child = joinName(directory, name);
    if (directoryExists(child)) result.push(child, ...recursiveDirectories(child, false));
  }
  return result;
}

/**
 * Rozwija kolejne człony wzorca ścieżki względem katalogu bazowego, uwzględniając dopasowanie
 * rekurencyjne dla członu obejmującego dowolną liczbę katalogów.
 *
 * @param base Ścieżka katalogu bazowego.
 * @param parts Pozostałe człony wzorca do rozwinięcia.
 * @param recursive Znacznik dopuszczenia dopasowania rekurencyjnego.
 * @returns Tablica ścieżek dopasowanych do wzorca.
 */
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

/**
 * Rozwija wzorzec ścieżki na listę dopasowanych ścieżek zgodnie z semantyką funkcji `glob.glob`;
 * człon dopasowania rekurencyjnego obejmuje zero lub więcej katalogów.
 *
 * @param pattern Wzorzec ścieżki.
 * @param recursive Znacznik dopuszczenia dopasowania rekurencyjnego.
 * @returns Tablica ścieżek dopasowanych do wzorca.
 */
function globPaths(pattern: string, recursive: boolean): string[] {
  if (pattern === "") return [];
  const absolute = pattern.startsWith("/");
  const parts = pattern.split("/");
  return expandParts(absolute ? "/" : "", absolute ? parts.slice(1) : parts, recursive);
}

export { leftStripChars, lastSegment, parseFloatText, formatFixed, globPaths, entryExists, directoryExists };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
