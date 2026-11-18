// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł podziału polecenia na słowa jak `shlex.split(tekst, comments=True)` Pythona w trybie POSIX.
// Odpowiada za cudzysłowy, ucieczki ukośnikiem, komentarze od znaku `#` do końca wiersza oraz błędy
// niezamkniętego cudzysłowu i ucieczki na końcu tekstu, zgłaszane jak ValueError.

import { PyValueError } from "./python.ts";

// --- Klasy znaków ---
/** Znaki białe rozdzielające słowa. */
const WHITESPACE = " \t\r\n";

/** Znaki cudzysłowów. */
const QUOTES = "'\"";

/** Cudzysłowy, w których działa ucieczka ukośnikiem. */
const ESCAPED_QUOTES = '"';

/** Znak ucieczki. */
const ESCAPE = "\\";

/** Znak początku komentarza. */
const COMMENT = "#";

// --- Podział ---
interface Reader {
  text: string;
  index: number;
  state: string | null;
  comments: boolean;
}

function skipLine(reader: Reader): void {
  const end = reader.text.indexOf("\n", reader.index);
  reader.index = end < 0 ? reader.text.length : end + 1;
}

function readToken(reader: Reader): string | null {
  let quoted = false;
  let escapedState = " ";
  let token = "";
  for (;;) {
    const next = reader.index < reader.text.length ? (reader.text[reader.index] as string) : "";
    reader.index++;
    const state = reader.state;
    if (state === null) {
      token = "";
      break;
    }
    if (state === " ") {
      if (!next) {
        reader.state = null;
        break;
      }
      if (WHITESPACE.includes(next)) {
        if (token || quoted) break;
        continue;
      }
      if (reader.comments && next === COMMENT) {
        skipLine(reader);
      } else if (next === ESCAPE) {
        escapedState = "a";
        reader.state = next;
      } else if (QUOTES.includes(next)) {
        reader.state = next;
      } else {
        token = next;
        reader.state = "a";
      }
    } else if (QUOTES.includes(state)) {
      quoted = true;
      if (!next) throw new PyValueError("No closing quotation");
      if (next === state) reader.state = "a";
      else if (next === ESCAPE && ESCAPED_QUOTES.includes(state)) {
        escapedState = state;
        reader.state = next;
      } else token += next;
    } else if (state === ESCAPE) {
      if (!next) throw new PyValueError("No escaped character");
      if (QUOTES.includes(escapedState) && next !== state && next !== escapedState) token += state;
      token += next;
      reader.state = escapedState;
    } else {
      if (!next) {
        reader.state = null;
        break;
      }
      if (WHITESPACE.includes(next)) {
        reader.state = " ";
        if (token || quoted) break;
        continue;
      }
      if (reader.comments && next === COMMENT) {
        skipLine(reader);
        reader.state = " ";
        if (token || quoted) break;
        continue;
      }
      if (QUOTES.includes(next)) reader.state = next;
      else if (next === ESCAPE) {
        escapedState = "a";
        reader.state = next;
      } else token += next;
    }
  }
  if (!quoted && token === "") return null;
  return token;
}

function shlexSplit(text: string, comments = true): string[] {
  const reader: Reader = { text, index: 0, state: " ", comments };
  const words: string[] = [];
  for (;;) {
    const token = readToken(reader);
    if (token === null) return words;
    words.push(token);
  }
}

export { shlexSplit };
