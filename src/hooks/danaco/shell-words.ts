// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł podziału polecenia powłoki na słowa w regułach `shlex.split` Pythona (tryb POSIX, bez
// komentarzy). Odpowiada za rozpoznanie słów rozdzielonych białymi znakami, cudzysłowów
// pojedynczych i podwójnych, ukośnika wyłączającego znak oraz pustych słów w cudzysłowie.

// --- Błąd składni ---
/** Błąd podziału polecenia: niezamknięty cudzysłów albo ukośnik na końcu tekstu. */
class ShellSyntaxError extends Error {}

// --- Stałe znaków ---
/** Białe znaki, które rozdzielają słowa polecenia. */
const WHITESPACE = " \t\r\n";

/** Ukośnik, który wyłącza specjalne znaczenie następnego znaku. */
const ESCAPE = "\\";

/** Znaki, od których zaczyna się cytat pojedynczy albo podwójny. */
const QUOTES = "'\"";

/** Znaki cytatu, wewnątrz którego ukośnik wyłącza następny znak. */
const ESCAPED_QUOTES = '"';

/** Stan automatu pomiędzy słowami polecenia. */
const BETWEEN = " ";

/** Stan automatu wewnątrz słowa polecenia. */
const WORD = "a";

// --- Automat podziału ---
/** Stan automatu: znak stanu, bieżące słowo i znacznik, że słowo zawierało cytat. */
interface ReadState {
  state: string;
  token: string;
  quoted: boolean;
  escapedState: string;
}

/** Obsługuje znak w stanie pomiędzy słowami; zwraca `true`, gdy słowo jest gotowe. */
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

/** Obsługuje znak wewnątrz cytatu; zwraca `true`, gdy słowo jest gotowe (nigdy w trybie POSIX). */
function stepQuoted(read: ReadState, character: string): void {
  read.quoted = true;
  if (character === read.state) read.state = WORD;
  else if (character === ESCAPE && ESCAPED_QUOTES.includes(read.state)) {
    read.escapedState = read.state;
    read.state = ESCAPE;
  } else read.token += character;
}

/** Obsługuje znak po ukośniku; w cytacie zachowuje ukośnik, gdy znak nie jest cytatem. */
function stepEscaped(read: ReadState, character: string): void {
  if (QUOTES.includes(read.escapedState) && character !== read.state && character !== read.escapedState)
    read.token += read.state;
  read.token += character;
  read.state = read.escapedState;
}

/** Obsługuje znak wewnątrz słowa; zwraca `true`, gdy słowo jest gotowe. */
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

/** Zgłasza błąd końca tekstu w stanie niedomkniętym; w pozostałych stanach nic nie robi. */
function checkEnd(state: string): void {
  if (QUOTES.includes(state)) throw new ShellSyntaxError("No closing quotation");
  if (state === ESCAPE) throw new ShellSyntaxError("No escaped character");
}

// --- Podział polecenia ---
/**
 * Dzieli polecenie na słowa jak `shlex.split` w trybie POSIX. Pusty cytat daje puste słowo;
 * niezamknięty cudzysłów albo ukośnik na końcu zgłaszają `ShellSyntaxError`.
 */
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
