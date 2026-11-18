// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł formatowania wzorców komunikatów. Odpowiada za podstawianie pól `{nazwa}` według reguł
// `string.Formatter` Pythona, którego używa moduł komunikatów serwera: ucieczki nawiasów,
// specyfikacja szerokości i wyrównania, indeks znaku oraz obcinanie białych znaków.
// Poza zakresem (wzorzec wraca bez zmian): dostęp do atrybutu, konwersje `!r` i `!a`,
// specyfikacje liczbowe inne niż wyrównanie liczby całkowitej; teksty serwera ich nie używają.

// --- Wartości pól i błąd formatowania ---
/** Wartość pola wzorca: napis albo liczba całkowita. */
type MessageValue = string | number;

/** Wartości pól wzorca według nazwy. */
type MessageValues = Record<string, MessageValue>;

/** Błąd formatowania; odpowiada wyjątkom Pythona, po których wzorzec wraca bez zmian. */
class FormatError extends Error {}

// --- Białe znaki według Pythona ---
/** Kody znaków, które `str.strip()` Pythona uznaje za białe (w tym separatory 0x1c–0x1f). */
const PYTHON_WHITESPACE: ReadonlySet<number> = new Set([
  0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x1c, 0x1d, 0x1e, 0x1f, 0x20, 0x85, 0xa0, 0x1680, 0x2000, 0x2001,
  0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x202f,
  0x205f, 0x3000,
]);

/** Obcina białe znaki z prawej strony tak jak `str.rstrip()` Pythona. */
function pythonRightStrip(text: string): string {
  let end = text.length;
  while (end > 0 && PYTHON_WHITESPACE.has(text.charCodeAt(end - 1))) end--;
  return text.slice(0, end);
}

/** Obcina białe znaki z obu stron tak jak `str.strip()` Pythona. */
function pythonStrip(text: string): string {
  const right = pythonRightStrip(text);
  let start = 0;
  while (start < right.length && PYTHON_WHITESPACE.has(right.charCodeAt(start))) start++;
  return right.slice(start);
}

/** Granice wierszy według `str.splitlines()` Pythona. */
const LINE_BREAK = /\r\n|[\n\r\x0b\x0c\x1c\x1d\x1e\x85\u2028\u2029]/;

/** Dzieli tekst na wiersze jak `str.splitlines()` Pythona, bez pustego wiersza na końcu. */
function pythonSplitLines(text: string): string[] {
  const lines = text.split(LINE_BREAK);
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** Dzieli tekst po ciągach białych znaków jak `str.split()` bez argumentu; puste człony pomija. */
function pythonSplit(text: string): string[] {
  const parts: string[] = [];
  let current = "";
  for (let index = 0; index < text.length; index++) {
    if (PYTHON_WHITESPACE.has(text.charCodeAt(index))) {
      if (current !== "") parts.push(current);
      current = "";
    } else {
      current += text[index];
    }
  }
  if (current !== "") parts.push(current);
  return parts;
}

/** Obcina z obu końców tekstu znaki z podanego zbioru, jak `str.strip(znaki)` Pythona. */
function pythonStripChars(text: string, characters: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && characters.includes(text[start] ?? "")) start++;
  while (end > start && characters.includes(text[end - 1] ?? "")) end--;
  return text.slice(start, end);
}

/**
 * Zamienia wartość na tekst jak `str()` Pythona dla wartości z JSON: brak wartości to `None`,
 * wartości logiczne to `True` i `False`, napis zostaje bez zmian.
 */
function pythonStr(value: unknown): string {
  if (value === null || value === undefined) return "None";
  if (value === true) return "True";
  if (value === false) return "False";
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  return JSON.stringify(value);
}

/** Zapisuje czas w postaci `RRRR-MM-DD GG:MM:SS UTC`, jak `time.strftime` z czasem uniwersalnym. */
function utcStamp(milliseconds: number): string {
  return new Date(milliseconds).toISOString().slice(0, 19).replace("T", " ") + " UTC";
}

/** Klasa znaków białych Pythona do budowy wyrażeń regularnych (treść nawiasu kwadratowego). */
const PYTHON_SPACE_CLASS = "\\t\\n\\x0b\\x0c\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";

/** Klasa znaków słowa Pythona (`\\w`): litery, liczby i podkreślenie w dowolnym piśmie. */
const PYTHON_WORD_CLASS = "\\p{L}\\p{N}_";

// --- Rozbiór pola: nazwa, konwersja i specyfikacja ---
/** Pole wzorca po rozbiorze oraz pozycja pierwszego znaku za polem. */
interface ParsedField {
  name: string;
  conversion: string | undefined;
  spec: string;
  next: number;
}

/**
 * Rozbiera pole zaczynające się za nawiasem otwierającym. Nawias w nazwie, brak nawiasu
 * zamykającego i niedomknięta specyfikacja są błędami, tak jak w Pythonie.
 */
function parseField(format: string, start: number): ParsedField {
  const end = format.length;
  let index = start;
  let current = "";
  let terminated = false;
  while (index < end) {
    current = format[index++] ?? "";
    if (current === "{") throw new FormatError("unexpected '{' in field name");
    if (current === "[") {
      while (index < end && format[index] !== "]") index++;
      continue;
    }
    if (current === "}" || current === ":" || current === "!") {
      terminated = true;
      break;
    }
  }
  if (!terminated) throw new FormatError("expected '}' before end of string");
  const name = format.slice(start, index - 1);
  if (current === "}") return { name, conversion: undefined, spec: "", next: index };
  let conversion: string | undefined;
  if (current === "!") {
    if (index >= end) throw new FormatError("end of string while looking for conversion specifier");
    conversion = format[index++] ?? "";
    if (index < end) {
      current = format[index++] ?? "";
      if (current === "}") return { name, conversion, spec: "", next: index };
      if (current !== ":") throw new FormatError("expected ':' after conversion specifier");
    }
  }
  const specStart = index;
  let depth = 1;
  while (index < end) {
    current = format[index++] ?? "";
    if (current === "{") depth++;
    else if (current === "}") {
      depth--;
      if (depth === 0) return { name, conversion, spec: format.slice(specStart, index - 1), next: index };
    }
  }
  throw new FormatError("unmatched '{' in format spec");
}

/** Człon dostępu po nazwie pola: atrybut po kropce albo klucz w nawiasach kwadratowych. */
interface FieldAccessor {
  attribute: boolean;
  key: string;
}

/** Dzieli nazwę pola na pierwszą część i człony dostępu, z błędami jak w Pythonie. */
function splitFieldName(name: string): { first: string; accessors: FieldAccessor[] } {
  let index = 0;
  while (index < name.length && name[index] !== "." && name[index] !== "[") index++;
  const first = name.slice(0, index);
  const accessors: FieldAccessor[] = [];
  while (index < name.length) {
    const marker = name[index++];
    if (marker === ".") {
      const from = index;
      while (index < name.length && name[index] !== "." && name[index] !== "[") index++;
      if (index === from) throw new FormatError("Empty attribute in format string");
      accessors.push({ attribute: true, key: name.slice(from, index) });
    } else if (marker === "[") {
      const from = index;
      while (index < name.length && name[index] !== "]") index++;
      if (index >= name.length) throw new FormatError("Missing ']' in format string");
      if (index === from) throw new FormatError("Empty attribute in format string");
      accessors.push({ attribute: false, key: name.slice(from, index) });
      index++;
    } else {
      throw new FormatError("Only '.' or '[' may follow ']' in format field specifier");
    }
  }
  return { first, accessors };
}

// --- Wartość pola i specyfikacja formatu ---
/** Wzorzec nazwy z samych cyfr; takie pole jest pozycyjne i bez argumentów błędne. */
const DIGITS = /^[0-9]+$/;

/**
 * Wyznacza wartość pola. Brakujące pole daje swoją nazwę w nawiasach, pole pozycyjne i puste
 * są błędem, indeks liczbowy zwraca znak napisu, a dostęp do atrybutu jest błędem.
 */
function fieldValue(name: string, values: MessageValues): MessageValue {
  if (name === "") throw new FormatError("automatic field numbering has no arguments");
  const { first, accessors } = splitFieldName(name);
  if (DIGITS.test(first)) throw new FormatError("positional field has no arguments");
  let value: MessageValue = Object.hasOwn(values, first) ? (values[first] ?? "") : "{" + first + "}";
  for (const accessor of accessors) {
    if (accessor.attribute) throw new FormatError("attribute access is not supported");
    if (typeof value !== "string" || !DIGITS.test(accessor.key)) throw new FormatError("invalid index");
    const characters = Array.from(value);
    const character = characters[Number(accessor.key)];
    if (character === undefined) throw new FormatError("string index out of range");
    value = character;
  }
  return value;
}

/** Wzorzec specyfikacji: wypełnienie i wyrównanie, zero, szerokość, precyzja i typ. */
const SPEC = /^(?:([\s\S])?([<>=^]))?(0)?([0-9]+)?(?:\.([0-9]+))?([a-zA-Z%])?$/u;

/**
 * Stosuje specyfikację formatu do wartości: wypełnienie, wyrównanie, szerokość i precyzję.
 * Napis domyślnie wyrównuje do lewej, liczba całkowita do prawej. Specyfikacje niedozwolone
 * dla napisu oraz nieobsługiwane typy liczbowe są błędem.
 */
function formatValue(value: MessageValue, spec: string): string {
  if (spec === "") return String(value);
  const match = SPEC.exec(spec);
  if (match === null) throw new FormatError("Invalid format specifier");
  const [, fillGiven, alignGiven, zero, widthText, precisionText, type] = match;
  const numeric = typeof value === "number";
  if (numeric && !Number.isInteger(value)) throw new FormatError("only integers are supported");
  if (type !== undefined && type !== (numeric ? "d" : "s")) throw new FormatError("Unknown format code");
  if (numeric && precisionText !== undefined) throw new FormatError("Precision not allowed in integer format");
  let fill = fillGiven ?? " ";
  let align = alignGiven ?? (numeric ? ">" : "<");
  if (zero !== undefined && fillGiven === undefined) {
    fill = "0";
    if (alignGiven === undefined && numeric) align = "=";
  }
  if (align === "=" && !numeric) throw new FormatError("'=' alignment not allowed in string format");
  let characters = Array.from(String(value));
  if (precisionText !== undefined) characters = characters.slice(0, Number(precisionText));
  const padding = Math.max(0, Number(widthText ?? "0") - characters.length);
  const body = characters.join("");
  if (padding === 0) return body;
  if (align === "<") return body + fill.repeat(padding);
  if (align === ">") return fill.repeat(padding) + body;
  if (align === "^") {
    const left = Math.floor(padding / 2);
    return fill.repeat(left) + body + fill.repeat(padding - left);
  }
  const sign = body.startsWith("-") ? "-" : "";
  return sign + fill.repeat(padding) + body.slice(sign.length);
}

// --- Formatowanie wzorca ---
/**
 * Formatuje wzorzec z ograniczeniem zagnieżdżenia specyfikacji. Podwójny nawias jest ucieczką,
 * pojedynczy nawias bez pary jest błędem.
 */
function formatTemplate(format: string, values: MessageValues, depth: number): string {
  if (depth < 0) throw new FormatError("Max string recursion exceeded");
  const end = format.length;
  let output = "";
  let index = 0;
  while (index < end) {
    const start = index;
    let current = "";
    let markup = false;
    while (index < end) {
      current = format[index++] ?? "";
      if (current === "{" || current === "}") {
        markup = true;
        break;
      }
    }
    const atEnd = index >= end;
    let length = index - start;
    if (markup && current === "}" && (atEnd || format[index] !== "}"))
      throw new FormatError("Single '}' encountered in format string");
    if (markup && atEnd && current === "{") throw new FormatError("Single '{' encountered in format string");
    if (markup && !atEnd) {
      if (format[index] === current) {
        index++;
        markup = false;
      } else {
        length--;
      }
    }
    output += format.slice(start, start + length);
    if (!markup) continue;
    const field = parseField(format, index);
    index = field.next;
    let value = fieldValue(field.name, values);
    if (field.conversion !== undefined) {
      if (field.conversion !== "s") throw new FormatError("conversion is not supported");
      value = String(value);
    }
    output += formatValue(value, formatTemplate(field.spec, values, depth - 1));
  }
  return output;
}

/**
 * Podstawia pola `{nazwa}` we wzorcu. Brakujące pole zostaje w tekście w nawiasach, a wzorzec
 * uszkodzony wraca bez zmian, tak jak w module komunikatów serwera.
 */
function render(template: string, values: MessageValues = {}): string {
  try {
    return formatTemplate(template, values, 2);
  } catch (failure) {
    if (failure instanceof FormatError) return template;
    throw failure;
  }
}

export {
  FormatError,
  PYTHON_SPACE_CLASS,
  PYTHON_WORD_CLASS,
  pythonStrip,
  pythonRightStrip,
  pythonSplitLines,
  pythonSplit,
  pythonStripChars,
  pythonStr,
  utcStamp,
  render,
};
export type { MessageValue, MessageValues };
