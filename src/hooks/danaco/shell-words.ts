// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Podział polecenia powłoki na słowa w regułach `shlex.split` Pythona (tryb POSIX, bez komentarzy).

/** Błąd podziału: niezamknięty cudzysłów albo ukośnik na końcu tekstu. */
class ShellSyntaxError extends Error {}

/** Znaki rozdzielające słowa, ukośnik i cudzysłowy. */
const WHITESPACE = " \t\r\n";
const ESCAPE = "\\";
const QUOTES = "'\"";
const ESCAPED_QUOTES = '"';

const BETWEEN = " ";
const WORD = "a";

/** Stan automatu i bieżące słowo. */
interface ReadState {
  state: string;
  token: string;
  quoted: boolean;
  escapedState: string;
}

/** Funkcje `step*` obsługują znak; `true` oznacza gotowe słowo. */
function stepBetween(read: ReadState, character: string): boolean {
  if (WHITESPACE.includes(character)) return read.token !== "" || read.quoted;
  if (character === ESCAPE) {
    read.escapedState = WORD;
    read.state = ESCAPE;
  } else if (QUOTES.includes(character)) {
    read.state = character;
  } else {
    read.token = character;
    read.state = WORD;
  }
  return false;
}

function stepQuoted(read: ReadState, character: string): void {
  read.quoted = true;
  if (character === read.state) read.state = WORD;
  else if (character === ESCAPE && ESCAPED_QUOTES.includes(read.state)) {
    read.escapedState = read.state;
    read.state = ESCAPE;
  } else read.token += character;
}

/** Znak po ukośniku; w cudzysłowie ukośnik zostaje przed znakiem innym niż ukośnik i cudzysłów. */
function stepEscaped(read: ReadState, character: string): void {
  if (QUOTES.includes(read.escapedState) && character !== read.state && character !== read.escapedState)
    read.token += read.state;
  read.token += character;
  read.state = read.escapedState;
}

function stepWord(read: ReadState, character: string): boolean {
  if (WHITESPACE.includes(character)) {
    read.state = BETWEEN;
    return read.token !== "" || read.quoted;
  }
  if (QUOTES.includes(character)) read.state = character;
  else if (character === ESCAPE) {
    read.escapedState = WORD;
    read.state = ESCAPE;
  } else read.token += character;
  return false;
}

/** Zgłasza błąd, gdy tekst kończy się w stanie niedomkniętym. */
function checkEnd(state: string): void {
  if (QUOTES.includes(state)) throw new ShellSyntaxError("No closing quotation");
  if (state === ESCAPE) throw new ShellSyntaxError("No escaped character");
}

/** Dzieli polecenie na słowa jak `shlex.split` w trybie POSIX. */
function shellWords(command: string): string[] {
  const words: string[] = [];
  let read: ReadState = { state: BETWEEN, token: "", quoted: false, escapedState: BETWEEN };
  for (const character of command) {
    let ready = false;
    if (read.state === BETWEEN) ready = stepBetween(read, character);
    else if (read.state === ESCAPE) stepEscaped(read, character);
    else if (QUOTES.includes(read.state)) stepQuoted(read, character);
    else ready = stepWord(read, character);
    if (ready) {
      words.push(read.token);
      read = { state: BETWEEN, token: "", quoted: false, escapedState: BETWEEN };
    }
  }
  checkEnd(read.state);
  if (read.token !== "" || read.quoted) words.push(read.token);
  return words;
}

export { ShellSyntaxError, shellWords };
