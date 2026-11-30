// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: partial-json (sektor SDK Danaco Code).
// Odpowiedzialność: moduł parsuje niedokończone wejście narzędzia odebrane ze strumienia; tokenizuje
//   tekst, przycina urwany ogon oraz domyka otwarte struktury, odtwarzając poprawny dokument JSON.
// Zależności: brak zależności modułowych; moduł operuje wyłącznie na typach standardowych.

/** Rodzaj tokenu analizatora częściowego JSON. */
type TokenType = "brace" | "paren" | "separator" | "delimiter" | "string" | "number" | "name";

/** Token: rodzaj i surowa wartość (napisy bez cudzysłowów, z sekwencjami ucieczki). */
interface Token {
  type: TokenType;
  value: string;
}

/** Słowa kluczowe JSON rozpoznawane jako nazwy: `true`, `false` i `null`. */
const NAME_WORDS: ReadonlySet<string> = new Set(["true", "false", "null"]);

function isDigit(char: string): boolean {
  return char >= "0" && char <= "9";
}

function isLetter(char: string): boolean {
  return (char >= "a" && char <= "z") || (char >= "A" && char <= "Z");
}

/** Tokenizuje tekst; niedomknięty napis nie daje tokenu, nieznane słowa są odrzucane razem z kolejnym znakiem. */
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

/**
 * Usuwa z końca tokeny niezdolne zamknąć poprawnej struktury (separator, urwana liczba, napis lub
 * liczba po przecinku albo `{`, przecinek); każde usunięcie powtarza przycinanie.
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

/** Domyka otwarte nawiasy od najgłębszego; token zamykający bez dopasowania usuwa szczyt stosu. */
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

/** Składa tokeny w tekst: napisy w cudzysłowach, pozostałe bez zmian; tokeny są łączone bez dodatkowych znaków. */
function serializeTokens(tokens: Token[]): string {
  return tokens.map((token) => (token.type === "string" ? `"${token.value}"` : token.value)).join("");
}

/** Parsuje częściowy JSON: tokenizacja, przycięcie, domknięcie, serializacja i JSON.parse. */
function parsePartialJson(text: string): unknown {
  return JSON.parse(serializeTokens(closeTokens(trimTokens(tokenize(text)))));
}

export type { Token, TokenType };
export { tokenize, trimTokens, closeTokens, serializeTokens, parsePartialJson, NAME_WORDS };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
