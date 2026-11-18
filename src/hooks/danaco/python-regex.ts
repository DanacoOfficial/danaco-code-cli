// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wyrażeń regularnych w składni modułu `re` Pythona. Odpowiada za przekład wzorca hooków
// serwera na wyrażenie silnika o tym samym znaczeniu: klasy `\s`, `\d` i `\w` oraz granica słowa
// obejmują znaki Unicode jak w Pythonie, kropka pomija wyłącznie znak nowego wiersza, a `$` pasuje
// także przed końcowym znakiem nowego wiersza. Konstrukcje bez odpowiednika są zgłaszane błędem.

import { PYTHON_SPACE_CLASS, PYTHON_WORD_CLASS } from "./python-format.ts";

// --- Opcje i błąd przekładu ---
/** Opcje wzorca: flagi `re.M`, `re.I`, `re.S` Pythona oraz wyszukiwanie wszystkich wystąpień. */
interface PythonRegexOptions {
  multiline?: boolean;
  ignoreCase?: boolean;
  dotAll?: boolean;
  global?: boolean;
}

/** Błąd przekładu wzorca: konstrukcja nieobsługiwana albo wzorzec niepoprawny w Pythonie. */
class PythonRegexError extends Error {
  /** Tworzy błąd z opisem konstrukcji i wzorcem, w którym wystąpiła. */
  constructor(reason: string, source: string) {
    super(reason + " in pattern " + JSON.stringify(source));
    this.name = "PythonRegexError";
  }
}

// --- Odpowiedniki konstrukcji Pythona ---
/** Znak słowa Pythona jako klasa znaków. */
const WORD = "[" + PYTHON_WORD_CLASS + "]";

/** Znak spoza słowa Pythona jako klasa znaków. */
const NOT_WORD = "[^" + PYTHON_WORD_CLASS + "]";

/** Granica słowa (`\b`): przejście między znakiem słowa a znakiem spoza słowa albo końcem. */
const BOUNDARY = "(?:(?<=" + WORD + ")(?!" + WORD + ")|(?<!" + WORD + ")(?=" + WORD + "))";

/** Miejsce, które nie jest granicą słowa (odpowiednik `\B` z Pythona). */
const NOT_BOUNDARY = "(?:(?<=" + WORD + ")(?=" + WORD + ")|(?<!" + WORD + ")(?!" + WORD + "))";

/** Początek całego tekstu, a nie wiersza (odpowiednik `\A` z Pythona). */
const TEXT_START = "(?<![\\s\\S])";

/** Koniec całego tekstu, a nie wiersza (odpowiednik `\Z` z Pythona). */
const TEXT_END = "(?![\\s\\S])";

/** Początek wiersza przy fladze `re.M`: początek tekstu albo pozycja za znakiem nowego wiersza. */
const LINE_START = "(?<![^\\n])";

/** Koniec wiersza przy fladze `re.M`: koniec tekstu albo pozycja przed znakiem nowego wiersza. */
const LINE_END = "(?=\\n|" + TEXT_END + ")";

/** Koniec tekstu dla `$` bez flagi `re.M`: także przed końcowym znakiem nowego wiersza. */
const LOOSE_END = "(?=\\n?" + TEXT_END + ")";

/** Znaki, których ucieczkę silnik przyjmuje poza klasą znaków. */
const SYNTAX_CHARACTERS = "^$\\.*+?()[]{}|/";

/** Ucieczki przenoszone bez zmian: znaki sterujące o tym samym zapisie w obu składniach. */
const SHARED_ESCAPES = "ntrfv";

// --- Ucieczki liczbowe ---
/** Zapisuje punkt kodowy jako ucieczkę szesnastkową silnika. */
function codePointEscape(code: number): string {
  return "\\u{" + code.toString(16) + "}";
}

/**
 * Czyta ucieczkę z cyframi szesnastkowymi o stałej długości (`\xHH`, `\uHHHH`, `\UHHHHHHHH`)
 * i zwraca jej zapis w silniku oraz pozycję za nią.
 */
function hexEscape(source: string, index: number, digits: number): [string, number] {
  const text = source.slice(index + 2, index + 2 + digits);
  if (text.length !== digits || !/^[0-9a-fA-F]+$/.test(text)) throw new PythonRegexError("incomplete escape", source);
  return [codePointEscape(Number.parseInt(text, 16)), index + 2 + digits];
}

/** Czyta ucieczkę ósemkową (do trzech cyfr) zaczynającą się na podanej pozycji cyfry. */
function octalEscape(source: string, start: number): [string, number] {
  let end = start;
  while (end < source.length && end - start < 3 && /[0-7]/.test(source[end] ?? "")) end++;
  return [codePointEscape(Number.parseInt(source.slice(start, end), 8)), end];
}

// --- Ucieczka poza klasą znaków ---
/** Przekłada ucieczkę stojącą poza klasą znaków; zwraca zapis w silniku i pozycję za ucieczką. */
function escapeOutside(source: string, index: number): [string, number] {
  const next = source[index + 1];
  if (next === undefined) throw new PythonRegexError("bad escape (end of pattern)", source);
  if (next === "s") return ["[" + PYTHON_SPACE_CLASS + "]", index + 2];
  if (next === "S") return ["[^" + PYTHON_SPACE_CLASS + "]", index + 2];
  if (next === "d") return ["\\p{Nd}", index + 2];
  if (next === "D") return ["\\P{Nd}", index + 2];
  if (next === "w") return [WORD, index + 2];
  if (next === "W") return [NOT_WORD, index + 2];
  if (next === "b") return [BOUNDARY, index + 2];
  if (next === "B") return [NOT_BOUNDARY, index + 2];
  if (next === "A") return [TEXT_START, index + 2];
  if (next === "Z") return [TEXT_END, index + 2];
  if (next === "a") return [codePointEscape(7), index + 2];
  if (SHARED_ESCAPES.includes(next)) return ["\\" + next, index + 2];
  if (next === "x") return hexEscape(source, index, 2);
  if (next === "u") return hexEscape(source, index, 4);
  if (next === "U") return hexEscape(source, index, 8);
  if (next === "0") return octalEscape(source, index + 1);
  if (/[1-9]/.test(next)) {
    const second = source[index + 2] ?? "";
    const length = /[0-9]/.test(second) ? 2 : 1;
    return ["(?:\\" + source.slice(index + 1, index + 1 + length) + ")", index + 1 + length];
  }
  if (/[A-Za-z]/.test(next)) throw new PythonRegexError("unsupported escape \\" + next, source);
  if (SYNTAX_CHARACTERS.includes(next)) return ["\\" + next, index + 2];
  return [next, index + 2];
}

// --- Klasa znaków ---
/** Przekłada ucieczkę stojącą w klasie znaków; zwraca zapis w silniku i pozycję za ucieczką. */
function escapeInClass(source: string, index: number): [string, number] {
  const next = source[index + 1];
  if (next === undefined) throw new PythonRegexError("bad escape (end of pattern)", source);
  if (next === "s") return [PYTHON_SPACE_CLASS, index + 2];
  if (next === "d") return ["\\p{Nd}", index + 2];
  if (next === "D") return ["\\P{Nd}", index + 2];
  if (next === "w") return [PYTHON_WORD_CLASS, index + 2];
  if (next === "S" || next === "W") throw new PythonRegexError("unsupported \\" + next + " inside a character class", source);
  if (next === "b") return [codePointEscape(8), index + 2];
  if (next === "a") return [codePointEscape(7), index + 2];
  if (SHARED_ESCAPES.includes(next)) return ["\\" + next, index + 2];
  if (next === "x") return hexEscape(source, index, 2);
  if (next === "u") return hexEscape(source, index, 4);
  if (next === "U") return hexEscape(source, index, 8);
  if (/[0-7]/.test(next)) return octalEscape(source, index + 1);
  if (/[A-Za-z89]/.test(next)) throw new PythonRegexError("unsupported escape \\" + next, source);
  if (SYNTAX_CHARACTERS.includes(next) || next === "-") return ["\\" + next, index + 2];
  return [next, index + 2];
}

/**
 * Przekłada klasę znaków zaczynającą się na podanej pozycji. Nawias zamykający na pierwszym
 * miejscu jest zwykłym znakiem, tak jak w Pythonie; zwraca zapis w silniku i pozycję za klasą.
 */
function characterClass(source: string, index: number): [string, number] {
  let position = index + 1;
  let output = "[";
  if (source[position] === "^") {
    output += "^";
    position++;
  }
  let first = true;
  for (;;) {
    const current = source[position];
    if (current === undefined) throw new PythonRegexError("unterminated character set", source);
    if (current === "]" && !first) return [output + "]", position + 1];
    first = false;
    if (current === "\\") {
      const [text, next] = escapeInClass(source, position);
      output += text;
      position = next;
      continue;
    }
    output += current === "]" || current === "[" ? "\\" + current : current;
    position++;
  }
}

// --- Grupy i kwantyfikator w nawiasach klamrowych ---
/** Kwantyfikator Pythona w nawiasach klamrowych: `{n}`, `{n,}`, `{,m}` albo `{n,m}`. */
const BRACE_QUANTIFIER = /^\{(\d*)(,(\d*))?\}/;

/**
 * Przekłada nawias klamrowy otwierający: poprawny kwantyfikator przenosi z uzupełnieniem dolnej
 * granicy, a każdy inny zapis traktuje jak zwykły znak, tak jak Python.
 */
function brace(source: string, index: number): [string, number] {
  const match = BRACE_QUANTIFIER.exec(source.slice(index));
  if (match === null || match[0] === "{}") return ["\\{", index + 1];
  const low = match[1] === "" ? "0" : (match[1] ?? "0");
  const high = match[2] === undefined ? "" : "," + (match[3] ?? "");
  return ["{" + low + high + "}", index + match[0].length];
}

/**
 * Przekłada początek grupy rozszerzonej Pythona: grupę nazwaną, odwołanie do nazwy i komentarz.
 * Zwraca `undefined`, gdy na podanej pozycji nie ma takiej konstrukcji.
 */
function extendedGroup(source: string, index: number): [string, number] | undefined {
  if (source.startsWith("(?P<", index)) return ["(?<", index + 4];
  if (source.startsWith("(?P=", index) || source.startsWith("(?#", index)) {
    const close = source.indexOf(")", index);
    if (close < 0) throw new PythonRegexError("missing )", source);
    if (source[index + 2] === "#") return ["", close + 1];
    return ["\\k<" + source.slice(index + 4, close) + ">", close + 1];
  }
  if (source.startsWith("(?(", index) || source.startsWith("(?>", index))
    throw new PythonRegexError("unsupported group " + source.slice(index, index + 3), source);
  return undefined;
}

// --- Przekład wzorca ---
/** Flagi wpisane na początku wzorca, np. `(?m)` albo `(?is)`. */
const INLINE_FLAGS = /^\(\?([a-zA-Z]+)\)/;

/** Flagi wzorca po uwzględnieniu flag wpisanych na jego początku oraz pozycja początku treści. */
interface ResolvedFlags {
  multiline: boolean;
  ignoreCase: boolean;
  dotAll: boolean;
  start: number;
}

/** Łączy flagi z opcji z flagami wpisanymi na początku wzorca; nieznana flaga jest błędem. */
function resolveFlags(source: string, options: PythonRegexOptions): ResolvedFlags {
  const flags = {
    multiline: options.multiline === true,
    ignoreCase: options.ignoreCase === true,
    dotAll: options.dotAll === true,
    start: 0,
  };
  const inline = INLINE_FLAGS.exec(source);
  if (inline === null) return flags;
  for (const letter of inline[1] ?? "") {
    if (letter === "m") flags.multiline = true;
    else if (letter === "i") flags.ignoreCase = true;
    else if (letter === "s") flags.dotAll = true;
    else if (letter !== "u") throw new PythonRegexError("unsupported inline flag " + letter, source);
  }
  flags.start = inline[0].length;
  return flags;
}

/** Przekłada treść wzorca Pythona na treść wyrażenia silnika przy ustalonych flagach. */
function translate(source: string, flags: ResolvedFlags): string {
  let output = "";
  let index = flags.start;
  while (index < source.length) {
    const current = source[index] ?? "";
    let step: [string, number] | undefined;
    if (current === "\\") step = escapeOutside(source, index);
    else if (current === "[") step = characterClass(source, index);
    else if (current === "{") step = brace(source, index);
    else if (current === "(") step = extendedGroup(source, index);
    if (step !== undefined) {
      output += step[0];
      index = step[1];
      continue;
    }
    if (current === ".") output += flags.dotAll ? "[\\s\\S]" : "[^\\n]";
    else if (current === "^") output += flags.multiline ? LINE_START : TEXT_START;
    else if (current === "$") output += flags.multiline ? LINE_END : LOOSE_END;
    else if (current === "}" || current === "]") output += "\\" + current;
    else output += current;
    index++;
  }
  return output;
}

/**
 * Buduje wyrażenie silnika ze wzorca w składni `re` Pythona. Wyrażenie bez opcji `global` nie
 * trzyma pozycji między wywołaniami, więc nadaje się do wielokrotnego sprawdzania.
 */
function pythonRegex(source: string, options: PythonRegexOptions = {}): RegExp {
  const flags = resolveFlags(source, options);
  const pattern = translate(source, flags);
  try {
    return new RegExp(pattern, "u" + (flags.ignoreCase ? "i" : "") + (options.global === true ? "g" : ""));
  } catch (error) {
    throw new PythonRegexError(error instanceof Error ? error.message : String(error), source);
  }
}

export { PythonRegexError, pythonRegex };
export type { PythonRegexOptions };
