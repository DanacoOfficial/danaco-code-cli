// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł parsera częściowego JSON. Odpowiada za odczyt niedokończonego wejścia narzędzia ze
// strumienia: tokenizuje tekst, przycina urwany ogon, domyka otwarte nawiasy i parsuje wynik,
// z regułami zgadywania identycznymi jak w pierwowzorze.

// --- Tokeny ---
/** Rodzaj tokenu częściowego JSON. */
type TokenType = "brace" | "paren" | "separator" | "delimiter" | "string" | "number" | "name";

/** Token: rodzaj i surowa wartość tekstowa (napisy bez cudzysłowów, z sekwencjami ucieczki). */
interface Token {
  type: TokenType;
  value: string;
}

/** Słowa dopuszczone jako tokeny nazw. */
const NAME_WORDS: ReadonlySet<string> = new Set(["true", "false", "null"]);

// --- Tokenizacja ---
/** Zwraca prawdę dla cyfry ASCII. */
function isDigit(char: string): boolean {
  return char >= "0" && char <= "9";
}

/** Zwraca prawdę dla litery ASCII. */
function isLetter(char: string): boolean {
  return (char >= "a" && char <= "z") || (char >= "A" && char <= "Z");
}

/**
 * Tokenizuje tekst: nawiasy i separatory jako tokeny strukturalne; napisy z zachowaniem sekwencji
 * ucieczki (niedomknięty napis nie daje tokenu); liczby z cyfr, kropki, e/E oraz znaku tuż po
 * e/E; słowa `true`, `false`, `null` jako nazwy, inne słowa odrzucane razem z kolejnym znakiem;
 * odwrotny ukośnik poza napisem i inne znaki pomijane.
 */
function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;
  while (index < text.length) {
    const char = text[index] as string;
    if (char === "\\") {
      index += 1;
      continue;
    }
    if (char === "{" || char === "}") {
      tokens.push({ type: "brace", value: char });
      index += 1;
      continue;
    }
    if (char === "[" || char === "]") {
      tokens.push({ type: "paren", value: char });
      index += 1;
      continue;
    }
    if (char === ":") {
      tokens.push({ type: "separator", value: char });
      index += 1;
      continue;
    }
    if (char === ",") {
      tokens.push({ type: "delimiter", value: char });
      index += 1;
      continue;
    }
    if (char === '"') {
      let value = "";
      index += 1;
      let closed = false;
      while (index < text.length) {
        const current = text[index] as string;
        if (current === '"') {
          closed = true;
          index += 1;
          break;
        }
        if (current === "\\") {
          if (index + 1 >= text.length) {
            index = text.length;
            break;
          }
          value += "\\" + text[index + 1];
          index += 2;
          continue;
        }
        value += current;
        index += 1;
      }
      if (closed) tokens.push({ type: "string", value });
      continue;
    }
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    if (isDigit(char) || char === "-" || char === ".") {
      let value = "";
      while (index < text.length) {
        const current = text[index] as string;
        const previous = value[value.length - 1];
        const signAfterExponent = (current === "+" || current === "-") && (previous === "e" || previous === "E");
        if (isDigit(current) || current === "." || current === "e" || current === "E" || signAfterExponent || (value === "" && current === "-")) {
          value += current;
          index += 1;
        } else break;
      }
      tokens.push({ type: "number", value });
      continue;
    }
    if (isLetter(char)) {
      let word = "";
      while (index < text.length && isLetter(text[index] as string)) {
        word += text[index];
        index += 1;
      }
      if (NAME_WORDS.has(word)) tokens.push({ type: "name", value: word });
      else index += 1;
      continue;
    }
    index += 1;
  }
  return tokens;
}

// --- Przycinanie urwanego ogona ---
/**
 * Usuwa z końca tokeny, które nie mogą zamknąć poprawnej struktury: separator; liczbę urwaną na
 * kropce, znaku albo e/E; napis lub liczbę stojącą po przecinku albo po otwierającej klamrze;
 * przecinek. Każde usunięcie powtarza przycinanie.
 */
function trimTokens(tokens: Token[]): Token[] {
  if (tokens.length === 0) return tokens;
  const last = tokens[tokens.length - 1] as Token;
  if (last.type === "separator") return trimTokens(tokens.slice(0, -1));
  if (last.type === "number" && /[.\-+eE]$/.test(last.value)) return trimTokens(tokens.slice(0, -1));
  if (last.type === "string" || last.type === "number") {
    const previous = tokens[tokens.length - 2];
    if (previous && (previous.type === "delimiter" || (previous.type === "brace" && previous.value === "{")))
      return trimTokens(tokens.slice(0, -1));
  }
  if (last.type === "delimiter") return trimTokens(tokens.slice(0, -1));
  return tokens;
}

// --- Domykanie i serializacja ---
/**
 * Domyka otwarte nawiasy: stos domknięć dla `{` i `[`; token zamykający usuwa ze stosu ostatnie
 * dopasowanie (brak dopasowania usuwa szczyt stosu); brakujące domknięcia dopisywane od
 * najgłębszego.
 */
function closeTokens(tokens: Token[]): Token[] {
  const stack: string[] = [];
  for (const token of tokens) {
    if (token.type === "brace" && token.value === "{") stack.push("}");
    else if (token.type === "paren" && token.value === "[") stack.push("]");
    else if ((token.type === "brace" && token.value === "}") || (token.type === "paren" && token.value === "]")) {
      const position = stack.lastIndexOf(token.value);
      stack.splice(position === -1 ? stack.length - 1 : position, 1);
    }
  }
  const closers = stack.reverse().map((value) => ({ type: value === "}" ? "brace" : "paren", value }) as Token);
  return [...tokens, ...closers];
}

/**
 * Składa tokeny w tekst: napisy w cudzysłowach z surową wartością, pozostałe bez zmian, bez
 * separatorów.
 */
function serializeTokens(tokens: Token[]): string {
  return tokens.map((token) => (token.type === "string" ? `"${token.value}"` : token.value)).join("");
}

/** Parsuje częściowy JSON: tokenizacja, przycięcie, domknięcie, serializacja i JSON.parse. */
function parsePartialJson(text: string): unknown {
  return JSON.parse(serializeTokens(closeTokens(trimTokens(tokenize(text)))));
}

export type { Token, TokenType };
export { tokenize, trimTokens, closeTokens, serializeTokens, parsePartialJson, NAME_WORDS };
