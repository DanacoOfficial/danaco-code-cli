// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: shell-fragments (warstwa hooków Danaco Code).
// Odpowiedzialność: moduł dzieli wiersz polecenia powłoki na części potrzebne regułom hooków.
//   Usuwa treść dokumentów „here”, wydobywa fragmenty kodu powłoki zagnieżdżone w podstawieniach
//   i w poleceniach wykonujących swój argument oraz rozdziela polecenie na pojedyncze polecenia
//   złożone ze słów. Wzorce są tłumaczone z semantyki modułu `re` Pythona.
// Zależności: moduł formatowania zgodnego z Pythonem oraz moduł współdzielony z funkcją
//   liczenia punktów kodowych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { codePointLength } from "../../shared/index.ts";
import { PYTHON_SPACE_CLASS, PYTHON_WORD_CLASS, pythonSplit, pythonStrip } from "./python-format.ts";

/** Znaki, których ucieczka zostaje także w trybie Unicode wyrażeń JavaScript. */
const SYNTAX_CHARACTERS = "^$\\.*+?()[]{}|/";

/**
 * Tłumaczy wzorzec modułu `re` Pythona na wzorzec JavaScript w trybie Unicode: `\s`, `\w`, `\d`
 * i `\b` dostają klasy Pythona, `.` pomija tylko `\n`, a `$` dopuszcza końcowy `\n`.
 */
function translatePattern(source: string): string {
  const space = PYTHON_SPACE_CLASS;
  const word = PYTHON_WORD_CLASS;
  const boundary = `(?:(?<=[${word}])(?![${word}])|(?<![${word}])(?=[${word}]))`;
  const notBoundary = `(?:(?<=[${word}])(?=[${word}])|(?<![${word}])(?![${word}]))`;
  let out = "";
  let inClass = false;
  for (let index = 0; index < source.length; index++) {
    const char = source[index] ?? "";
    if (char === "\\") {
      const next = source[index + 1] ?? "";
      index++;
      if (next === "s") out += inClass ? space : `[${space}]`;
      else if (next === "S") out += inClass ? "\\S" : `[^${space}]`;
      else if (next === "w") out += inClass ? word : `[${word}]`;
      else if (next === "W") out += inClass ? "\\W" : `[^${word}]`;
      else if (next === "d") out += "\\p{Nd}";
      else if (next === "D") out += "\\P{Nd}";
      else if (next === "b" && !inClass) out += boundary;
      else if (next === "B" && !inClass) out += notBoundary;
      else if (next === "-") out += inClass ? "\\-" : "-";
      else if (SYNTAX_CHARACTERS.includes(next) || /[A-Za-z0-9]/.test(next)) out += "\\" + next;
      else out += next;
      continue;
    }
    if (inClass) {
      if (char === "]") inClass = false;
      out += char;
      continue;
    }
    if (char === "[") {
      inClass = true;
      out += char;
      if (source[index + 1] === "^") {
        out += "^";
        index++;
      }
      if (source[index + 1] === "]") {
        out += "\\]";
        index++;
      }
      continue;
    }
    if (char === ".") out += "[^\\n]";
    else if (char === "$") out += "(?=\\n?(?![\\s\\S]))";
    else out += char;
  }
  return out;
}

function pyRe(source: string, flags = ""): RegExp {
  return new RegExp(translatePattern(source), flags.includes("u") ? flags : flags + "u");
}

/** Wzorzec dopasowuje znacznik dokumentu „here” w wierszu polecenia. */
const HEREDOC_MARKER = pyRe(String.raw`<<-?\s*['"]?([A-Za-z_][A-Za-z0-9_]*)['"]?`, "g");

/** Zwraca tekst polecenia bez treści dokumentów „here”; wiersz ze znacznikiem zostaje. */
function withoutHeredoc(text: string): string {
  const result: string[] = [];
  const lines = text.split("\n");
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? "";
    result.push(line);
    for (const found of line.matchAll(HEREDOC_MARKER)) {
      const marker = found[1] ?? "";
      index++;
      while (index < lines.length && pythonStrip(lines[index] ?? "") !== marker) index++;
    }
    index++;
  }
  return result.join("\n");
}

/** Polecenia, które wykonują swój argument jako kod powłoki (`ssh host '…'`, `bash -c "…"`). */
const EXECUTORS = pyRe(String.raw`(^|[\s/])(ssh|bash|sh|zsh|dash|ksh|su|runuser|eval|watch|parallel)(\s|$)`);
/** Wzorzec dopasowuje podstawienie polecenia w nawiasach albo w odwrotnych apostrofach. */
const SUBSTITUTION = pyRe(String.raw`\$\(([^()]*)\)|` + "`([^`]*)`", "g");
/** Wzorzec dopasowuje napis w apostrofach albo w cudzysłowie. */
const QUOTED = pyRe(String.raw`'([^']*)'|"((?:[^"\\]|\\.)*)"`, "g");
/** Znaki, po których zaczyna się nowe polecenie. */
const COMMAND_STARTS = ["|", ";", "&", "\n", "("];

/** Zwraca tekst oraz zagnieżdżone w nim fragmenty kodu powłoki do głębokości trzech poziomów. */
function fragments(text: string, depth = 0): string[] {
  const result = [text];
  if (depth >= 3) return result;
  for (const found of text.matchAll(SUBSTITUTION)) {
    const inner = found[1] !== undefined ? found[1] : found[2];
    if (inner && pythonStrip(inner)) result.push(...fragments(inner, depth + 1));
  }
  for (const found of text.matchAll(QUOTED)) {
    const before = text.slice(0, found.index);
    const start = Math.max(...COMMAND_STARTS.map((char) => before.lastIndexOf(char))) + 1;
    if (!EXECUTORS.test(before.slice(start))) continue;
    const inner = found[1] !== undefined ? found[1] : (found[2] ?? "").replaceAll('\\"', '"');
    if (inner && codePointLength(pythonStrip(inner)) > 1) result.push(...fragments(inner, depth + 1));
  }
  return result;
}

/** Tablica zastępuje znaki dzielące polecenie znakami zastępczymi wewnątrz cudzysłowów. */
const HIDE: Readonly<Record<string, string>> = {
  " ": "\x00", "|": "\x01", ";": "\x02", "&": "\x03", "(": "\x04", ")": "\x05", "\n": "\x06", "`": "\x07",
  "$": "\x08",
};
/** Tablica odwraca zastąpienia dokonane przez tablicę `HIDE`. */
const REVEAL: Readonly<Record<string, string>> = Object.fromEntries(Object.entries(HIDE).map(([a, b]) => [b, a]));
/** Wzorzec dopasowuje napis w cudzysłowie, w którym operatory są ukrywane. */
const QUOTED_WHOLE = pyRe(String.raw`'[^']*'|"(?:[^"\\]|\\.)*"`, "g");
/** Wzorzec dopasowuje operatory powłoki dzielące polecenia. */
const OPERATORS = pyRe(String.raw`\|\||&&|[|;&\n()` + "`" + String.raw`]|\$\(`);

function translateChars(text: string, table: Readonly<Record<string, string>>): string {
  let out = "";
  for (const char of text) out += table[char] ?? char;
  return out;
}

/** Zwraca pojedyncze polecenia (po operatorach powłoki) jako listy słów. */
function segments(text: string): string[][] {
  const hidden = text.replace(QUOTED_WHOLE, (match) => translateChars(match, HIDE));
  const result: string[][] = [];
  for (const part of hidden.split(OPERATORS)) {
    const words = pythonSplit(part).map((word) => translateChars(word, REVEAL));
    if (words.length > 0) result.push(words);
  }
  return result;
}

export { fragments, pyRe, segments, translatePattern, withoutHeredoc };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
