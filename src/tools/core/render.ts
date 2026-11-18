// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł renderowania tekstu wyniku. Odpowiada za oczyszczanie tekstu (surogaty, BOM, ANSI, znaki
// sterujące), zapis par `klucz=wartość`, wierszy tabelarycznych i zwartego JSON bez pól pustych
// oraz lint ramy wyniku według reguł czystego wyniku pierwowzoru.

// --- Oczyszczanie tekstu ---
/** Znaki sterujące poza nową linią i tabulatorem. */
const CONTROL = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;
/** Sekwencje sterujące ANSI (CSI). */
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;

/** Zamienia samotny surogat: U+DC80–U+DCFF (bajt spoza UTF-8) na `\xNN`, inne na znak zastępczy. */
function surrogateText(unit: number): string {
  return unit >= 0xdc80 && unit <= 0xdcff ? "\\x" + (unit - 0xdc00).toString(16).padStart(2, "0") : "�";
}

/** Czy jednostka kodu to surogat górny. */
function isHigh(unit: number): boolean {
  return unit >= 0xd800 && unit <= 0xdbff;
}

/** Czy jednostka kodu to surogat dolny. */
function isLow(unit: number): boolean {
  return unit >= 0xdc00 && unit <= 0xdfff;
}

/** Zamienia samotne surogaty napisu; pary surogatów zostają bez zmian. */
function scrubText(text: string): string {
  let result = "";
  for (let index = 0; index < text.length; index++) {
    const unit = text.charCodeAt(index);
    if (isHigh(unit) && index + 1 < text.length && isLow(text.charCodeAt(index + 1))) {
      result += text.slice(index, index + 2);
      index++;
    } else if (isHigh(unit) || isLow(unit)) result += surrogateText(unit);
    else result += text[index];
  }
  return result;
}

/**
 * Zamienia znaki zastępcze (bajty spoza UTF-8 w nazwach plików) na zapis `\xNN`, aby wynik dało się
 * zapisać jako UTF-8; działa rekurencyjnie na napisach, tablicach i obiektach (także kluczach).
 */
function scrub<T>(value: T): T {
  if (typeof value === "string") return scrubText(value) as T;
  if (Array.isArray(value)) return value.map((item) => scrub(item)) as T;
  if (typeof value === "object" && value !== null)
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [scrubText(key), scrub(item)])) as T;
  return value;
}

/**
 * Usuwa BOM, ANSI sequences, znaki sterujące (poza `\n` i `\t`) oraz puste wiersze z początku i
 * końca.
 */
function sanitize(text: string): string {
  const cleaned = scrubText(text).replace(/^\ufeff/, "").replace(ANSI, "").replace(/\r\n/g, "\n").replace(CONTROL, "");
  return cleaned.replace(/^\n+|\n+$/g, "");
}

// --- Pary klucz=wartość, wiersze i zwarty JSON ---
/**
 * Wartość pary: w cudzysłowie, gdy pusta albo zawiera biały znak, `=` lub `"`; wartość logiczna
 * jako `1` albo `0`.
 */
function kvValue(value: unknown): string {
  if (typeof value === "boolean") return value ? "1" : "0";
  const text = String(value);
  if (!text || /[\s="]/.test(text)) return '"' + text.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n") + '"';
  return text;
}

/**
 * Wartość pusta: `null`, `undefined`, `""`, `[]` albo `{}`; `0` i `false` niosą informację i
 * zostają.
 */
function isEmpty(value: unknown): boolean {
  if (value === null || value === undefined || value === "") return true;
  if (Array.isArray(value)) return value.length === 0;
  return typeof value === "object" && Object.keys(value as Record<string, unknown>).length === 0;
}

/** Czy wartość jest skalarem zapisywanym w parze. */
function isScalar(value: unknown): value is string | number | boolean {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean";
}

/**
 * Wiersz `klucz=wartość` z pól skalarnych niepustych, w podanej kolejności (domyślnie kolejność
 * danych).
 */
function renderPairs(data: Record<string, unknown>, order?: string[]): string {
  const keys = order ?? Object.keys(data);
  return keys
    .filter((key) => key in data && !isEmpty(data[key]) && isScalar(data[key]))
    .map((key) => key + "=" + kvValue(data[key]))
    .join(" ");
}

/** Wiersze tabelaryczne rozdzielone tabulatorem, bez nagłówka; brakujący klucz daje pusty tekst. */
function renderRows(rows: Record<string, unknown>[], order: string[]): string {
  return rows.map((row) => order.map((key) => (row[key] === undefined ? "" : String(row[key]))).join("\t")).join("\n");
}

/** Usuwa pola puste z obiektów rekurencyjnie; tablice zachowują wszystkie elementy. */
function withoutEmpty<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => withoutEmpty(item)) as T;
  if (typeof value === "object" && value !== null)
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, item]) => !isEmpty(item))
        .map(([key, item]) => [key, withoutEmpty(item)]),
    ) as T;
  return value;
}

/** JSON bez odstępów i bez pól pustych, z kluczami w kolejności danych wyniku. */
function renderJson(data: Record<string, unknown>): string {
  return JSON.stringify(withoutEmpty(data));
}

// --- Lint ramy wyniku ---
/** Frazy-wypełniacze na początku wiersza. */
const FILLERS = ["Sukces", "Success", "Gotowe", "Done", "Wynik:", "Result:", "Operacja zakończona", "Poniżej", "Oto "];
/** Nazwy pól technicznych, które nie należą do tekstu dla modelu. */
const TECHNICAL_FIELD_NAMES = ["elapsed_ms", "request_id", "bytes_out", "est_tokens", "cached", "saved_tokens_est", "limits_hit"];
/** Linia ozdobna złożona z samych znaków ramki. */
const RULE_LINE = /^[=\-_*#~─━═┌└│]{3,}$/;
/** Pole z wartością pustą zapisaną dosłownie. */
const EMPTY_FIELD = /=(None|null|\[\]|\{\})(\s|$)/;
/** Początek śladu wyjątku interpretera Pythona. */
const TRACEBACK_HEAD = "Traceback (most recent call last)";

/**
 * Czy którykolwiek wiersz (poza liniami sterującymi i podpowiedziami) zawiera nazwę pola
 * technicznego.
 */
function hasTechnicalField(lines: string[]): boolean {
  return lines.some((line) => !line.startsWith("…[") && !line.startsWith("hint:") && TECHNICAL_FIELD_NAMES.some((name) => new RegExp("\\b" + name + "\\b").test(line)));
}

/** Czy tekst zawiera symbol piktograficzny (kategoria `So` powyżej U+2190). */
function hasPictographs(text: string): boolean {
  for (const char of text) {
    const point = char.codePointAt(0) ?? 0;
    if (point > 0x2190 && /\p{So}/u.test(char)) return true;
  }
  return false;
}

/** Reguły czystego wyniku w kolejności zgłaszania: nazwa naruszenia i czy wystąpiło. */
function lintFindings(text: string, lines: string[], mode: string): [string, boolean][] {
  return [
    ["blank lines at the start or end", text !== text.replace(/^\n+|\n+$/g, "") || text.endsWith("\n")],
    ["double blank line", text.includes("\n\n\n")],
    ["BOM character", text.includes("\ufeff")],
    ["exception traceback", lines.some((line) => line.startsWith(TRACEBACK_HEAD))],
    ["ANSI sequences", new RegExp(ANSI.source).test(text) || text.includes("\x1b")],
    ["decorative line", mode !== "markdown" && lines.some((line) => RULE_LINE.test(line))],
    ["Markdown heading", mode !== "markdown" && lines.some((line) => line.startsWith("#"))],
    ["pictographic symbols", hasPictographs(text)],
    ["trailing spaces", lines.some((line) => line !== line.replace(/\s+$/, ""))],
    ["filler phrase", lines.some((line) => FILLERS.some((filler) => line.startsWith(filler)))],
    ["empty field value", EMPTY_FIELD.test(text)],
    ["technical metadata in text", hasTechnicalField(lines)],
  ];
}

/**
 * Naruszenia reguł czystego wyniku w ramie tekstu (pusta lista oznacza czysty wynik). Wiersz
 * nagłówkowy `@ …` jest pomijany, a fragmenty `verbatim` (treść pobrana albo odczytana) są
 * zastępowane słowem `content`, bo narzędzie nie ma wpływu na ich postać.
 */
function lintText(text: string, mode = "text", verbatim: Iterable<string> | string = []): string[] {
  let framed = text;
  for (const fragment of typeof verbatim === "string" ? [verbatim] : verbatim) if (fragment) framed = framed.split(fragment).join("content");
  let lines = framed.split("\n");
  if (lines.length > 0 && (lines[0] ?? "").startsWith("@ ")) {
    lines = lines.slice(1);
    framed = lines.join("\n");
  }
  return lintFindings(framed, lines, mode)
    .filter(([, found]) => found)
    .map(([message]) => message);
}

export { scrub, sanitize, kvValue, isEmpty, renderPairs, renderRows, withoutEmpty, renderJson, lintText };
